import { useReportPhotoUploads } from './useReportPhotoUploads.ts';
import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  LogIn,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import {
  analyzeUploadedMedia,
  createReport,
} from '../../services/apiClient.ts';
import {
  ITEM_CATEGORIES,
  VALIDATION_LIMITS,
  type CampusZone,
  type ItemCategory,
} from '../../shared/constants/domain.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';
import { USER_CATEGORY_LABELS } from '../../shared/utils/reportLabels.ts';
import { createReportSchema } from '../../validation/report.schema.ts';
import {
  buildVenueLabel,
  CampusLocationInput,
} from '../../components/forms/CampusLocationInput.tsx';
import {
  PrivatePhotoUploader,
  type StagedPhoto,
} from '../../components/forms/PrivatePhotoUploader.tsx';

interface LostItemFlowProps {
  onNavigate: (route: AppRouteId) => void;
  onReportCreated: () => void;
}

function defaultLocalDateTime(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function LostItemFlow({ onNavigate, onReportCreated }: LostItemFlowProps) {
  const { user, signingIn, signInWithGoogle, getIdToken } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: Optional photo + item basics
  const [categoryHint, setCategoryHint] = useState<ItemCategory>('electronics');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<StagedPhoto[]>([]);
  const [zeroPhotoChosen, setZeroPhotoChosen] = useState(false);

  // AI photo recognition state
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false);
  const [aiStatusNote, setAiStatusNote] = useState<string | null>(null);
  const [analysisAttempt, setAnalysisAttempt] = useState(0);
  const [analysisFailed, setAnalysisFailed] = useState(false);
  const uploadPhotos = useReportPhotoUploads();
  const submitKey = useRef<string>(null);
  const submissionInFlight = useRef(false);
  const [investigationDelayed, setInvestigationDelayed] = useState(false);

  // Structured editable attributes (auto-filled when available, editable anytime)
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [primaryColor, setPrimaryColor] = useState('');
  const [material, setMaterial] = useState('');
  const [distinctiveMarks, setDistinctiveMarks] = useState('');

  // Step 2: Where and when?
  const [campusZone, setCampusZone] = useState<CampusZone>('Library');
  const [customSpot, setCustomSpot] = useState('');
  const [occurredAtLocal, setOccurredAtLocal] = useState(defaultLocalDateTime);

  // Step 3: Additional private details
  const [privatePrompt, setPrivatePrompt] = useState('');
  const [privateSecret, setPrivateSecret] = useState('');

  const [stepError, setStepError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  useEffect(() => {
    if (photos.length === 0) {
      setAnalyzingPhoto(false);
      setAnalysisFailed(false);
      setAiStatusNote(null);
      return;
    }
    setZeroPhotoChosen(false);
    const uid = user?.uid;
    if (!uid) {
      setAnalyzingPhoto(false);
      return;
    }

    let cancelled = false;
    const runIdentification = async () => {
      setAnalyzingPhoto(true);
      setAiStatusNote(null);
      setAnalysisFailed(false);
      try {
        const idToken = await getIdToken();
        if (cancelled) return;
        if (!idToken) throw new Error('Please sign in again to identify the photo.');

        const mediaIds = await uploadPhotos(photos, uid, idToken, categoryHint === 'documents_id');
        if (cancelled) return;

        const res = await analyzeUploadedMedia(
          idToken,
          mediaIds,
          title.trim() || description.trim() || undefined,
        );
        if (cancelled) return;

        if (res.analysis) {
          const a = res.analysis;
          setCategoryHint((prev) =>
            prev === 'electronics' && a.canonicalCategory ? a.canonicalCategory : prev,
          );
          if (a.itemName) setTitle((current) => current.trim() ? current : a.itemName);
          if (a.structuredDescription) {
            setDescription((current) => current.trim() ? current : (a.structuredDescription ?? current));
          }
          if (a.brand && a.brand !== 'unknown') setBrand((current) => current.trim() ? current : (a.brand ?? current));
          if (a.model && a.model !== 'unknown') setModel((current) => current.trim() ? current : (a.model ?? current));
          if (a.primaryColors.length > 0) {
            setPrimaryColor((current) => current.trim() ? current : (a.primaryColors.join(', ') ?? current));
          }
          if (a.materials.length > 0) {
            setMaterial((current) => current.trim() ? current : (a.materials.join(', ') ?? current));
          }
          if (a.distinctiveMarks.length > 0) {
            setDistinctiveMarks((current) => current.trim() ? current : (a.distinctiveMarks.join(', ') ?? current));
          }
          setAiStatusNote(
            'Item details filled from your photo. Edit anything below before continuing.',
          );
        } else {
          setAnalysisFailed(res.fallbackRequired);
          setAiStatusNote(res.message);
        }
      } catch (error) {
        if (!cancelled) {
          setAnalysisFailed(true);
          const reason = error instanceof Error ? error.message : 'Photo identification failed.';
          setAiStatusNote(`${reason} You can enter the item details manually.`);
        }
      } finally {
        if (!cancelled) setAnalyzingPhoto(false);
      }
    };

    void runIdentification();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos.map((p) => p.localId).join(','), user?.uid, analysisAttempt]);

  const validateStep1 = (): boolean => {
    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    if (cleanTitle.length < VALIDATION_LIMITS.TITLE_MIN) {
      setStepError('Please enter a short item name (at least 3 characters).');
      return false;
    }
    if (cleanDesc.length < VALIDATION_LIMITS.DESCRIPTION_MIN) {
      setStepError(
        'Please describe what it looks like (at least 15 characters) so we can match it.',
      );
      return false;
    }
    setStepError(null);
    return true;
  };

  const validateStep2 = (): boolean => {
    if (campusZone === 'Other' && customSpot.trim().length < 2) {
      setStepError('Please type where on campus you last had it.');
      return false;
    }
    if (!occurredAtLocal || Number.isNaN(Date.parse(occurredAtLocal))) {
      setStepError('Please choose an approximate date and time.');
      return false;
    }
    setStepError(null);
    return true;
  };

  const handleNext = () => {
    if (step === 1 && validateStep1()) {
      setStep(2);
    } else if (step === 2 && validateStep2()) {
      setStep(3);
    }
  };

  const handleContinueWithoutPhoto = () => {
    setPhotos([]);
    setZeroPhotoChosen(true);
    setAiStatusNote(null);
    const titleEl = document.getElementById('lost-title');
    titleEl?.focus();
  };

  const handleSubmit = async () => {
    setStepError(null);
    if (!validateStep1() || !validateStep2()) return;

    if (!user) {
      setStepError('Please sign in with Google to submit your report.');
      return;
    }

    const fullDescription = distinctiveMarks.trim()
      ? `${description.trim()}\nDistinctive details: ${distinctiveMarks.trim()}`
      : description.trim();

    const confidentialClues = [];
    if (privateSecret.trim().length > 0) {
      if (privateSecret.trim().length < VALIDATION_LIMITS.CONFIDENTIAL_CLUE_MIN) {
        setStepError('Private detail must be at least 5 characters, or leave it blank.');
        return;
      }
      confidentialClues.push({
        promptHint: privatePrompt.trim() || 'Private identifying detail',
        secretDetail: privateSecret.trim(),
      });
    }

    const colors = primaryColor
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);
    const materialsList = material
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);
    const featuresList = distinctiveMarks
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

    if (submissionInFlight.current) return;
    submissionInFlight.current = true;
    setSubmitting(true);
    try {
      const idToken = await getIdToken();
      if (!idToken) {
        throw new Error('Could not verify your sign-in session. Please try again.');
      }

      const uploadedMediaIds = await uploadPhotos(
        photos, user.uid, idToken, categoryHint === 'documents_id',
      );

      const structuredAttributes =
        brand.trim() ||
        model.trim() ||
        colors.length > 0 ||
        materialsList.length > 0 ||
        featuresList.length > 0
          ? {
              ...(brand.trim() ? { brand: brand.trim() } : {}),
              ...(model.trim() ? { model: model.trim() } : {}),
              ...(colors.length > 0 ? { primaryColors: colors } : {}),
              ...(materialsList.length > 0 ? { materials: materialsList } : {}),
              ...(featuresList.length > 0
                ? { distinctiveFeatures: featuresList }
                : {}),
            }
          : undefined;

      const payload = createReportSchema.parse({
        type: 'lost',
        title: title.trim(),
        description: fullDescription.slice(0, VALIDATION_LIMITS.DESCRIPTION_MAX),
        categoryHint,
        occurredAt: new Date(occurredAtLocal).toISOString(),
        location: {
          campusZone,
          venueLabel: buildVenueLabel(campusZone, customSpot),
          cityOrArea: 'Campus',
        },
        ...(structuredAttributes ? { structuredAttributes } : {}),
        privateMediaIds: uploadedMediaIds,
        confidentialClues,
      });

      submitKey.current ??= crypto.randomUUID();
      const saved = await createReport(idToken, payload, submitKey.current);
      setInvestigationDelayed(['scheduling_failed', 'retry_required', 'failed'].includes(saved.investigationStatus ?? ''));
      setSubmitSuccess(true);
      onReportCreated();
    } catch (err) {
      setStepError(
        err instanceof Error ? err.message : 'Unable to submit your report right now.',
      );
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  };

  if (submitSuccess) {
    return (
      <section
        role="status"
        className="rounded-2xl border border-[#CBE6E1] bg-white p-6 sm:p-8 space-y-5"
      >
        <div className="flex items-start gap-3">
          <CheckCircle2
            className="mt-0.5 h-6 w-6 shrink-0 text-[#087F73]"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-[#102421]">
              Report submitted.
            </h1>
            <p className="text-sm text-[#4A615D]">
              {investigationDelayed
                ? 'You can start the search from My Reports.'
                : 'We’ll notify you when a possible match is found. Check My Reports or Matches anytime.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="min-h-[44px] whitespace-nowrap rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
          >
            Check Matches
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[44px] whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-5 py-2.5 text-sm font-semibold text-[#102421] hover:bg-[#F7F9F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
          >
            Go to My Reports
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() =>
              step === 1 ? onNavigate('home') : setStep((s) => (s - 1) as 1 | 2)
            }
            className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-[#4A615D] hover:text-[#102421]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{step === 1 ? 'Home' : 'Back'}</span>
          </button>
          <h1 className="text-2xl font-bold tracking-tight text-[#102421]">
            {step === 1
              ? 'What did you lose?'
              : step === 2
                ? 'Where and when?'
                : 'Item details & verification clue'}
          </h1>
        </div>

        <span className="font-mono text-xs font-medium text-[#4A615D] tabular-nums">
          Step {step} of 3
        </span>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#DCE4E1]">
        <div
          className="h-full rounded-full bg-[#087F73] transition-all duration-200"
          style={{ width: `${(step / 3) * 100}%` }}
        />
      </div>

      <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-5">
        {step === 1 ? (
          <>
            <PrivatePhotoUploader
              photos={photos}
              onChange={setPhotos}
              maxPhotos={3}
              isSensitiveDocument={categoryHint === 'documents_id'}
              optionalNote="Have a photo of the item? (completely optional)"
            />

            {photos.length === 0 && !zeroPhotoChosen ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EDF2F0] bg-[#F7F9F8] px-4 py-2.5">
                <p className="text-xs text-[#4A615D]">
                  No photo? You can match using brand, color, and description alone.
                </p>
                <button
                  type="button"
                  onClick={handleContinueWithoutPhoto}
                  className="min-h-[36px] whitespace-nowrap rounded-lg border border-[#CBD7D3] bg-white px-3 py-1.5 text-xs font-semibold text-[#102421] hover:border-[#087F73] hover:text-[#087F73] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                >
                  Continue without photo
                </button>
              </div>
            ) : null}

            {analyzingPhoto ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border border-[#CBE6E1] bg-[#E9F5F3] px-4 py-3 text-sm font-medium text-[#087F73]"
              >
                <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                <span>Identifying your item…</span>
              </div>
            ) : aiStatusNote ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] px-4 py-2.5 text-xs text-[#102421]"
              >
                <Sparkles
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#087F73]"
                  aria-hidden="true"
                />
                <span>{aiStatusNote}</span>
                {analysisFailed ? (
                  <button
                    type="button"
                    className="shrink-0 font-semibold text-[#087F73] underline"
                    onClick={() => setAnalysisAttempt((attempt) => attempt + 1)}
                  >
                    Retry identification
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="lost-category"
                  className="block text-sm font-medium text-[#102421]"
                >
                  Category
                </label>
                <select
                  id="lost-category"
                  value={categoryHint}
                  onChange={(e) => setCategoryHint(e.target.value as ItemCategory)}
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 text-sm text-[#102421] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
                >
                  {(Object.values(ITEM_CATEGORIES) as ItemCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {USER_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lost-title"
                  className="block text-sm font-medium text-[#102421]"
                >
                  Item name
                </label>
                <input
                  id="lost-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={VALIDATION_LIMITS.TITLE_MAX}
                  placeholder="e.g., Silver Casio watch or wireless earbuds"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lost-description"
                className="block text-sm font-medium text-[#102421]"
              >
                Describe what it looks like
              </label>
              <textarea
                id="lost-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={VALIDATION_LIMITS.DESCRIPTION_MAX}
                placeholder="e.g., Matte black wireless earphones inside a dark grey zip pouch, small scratch on top"
                className="w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
              />
              <p className="text-xs text-[#4A615D]">
                Share what you remember — color, brand, strap, or stickers help match without a photo.
              </p>
            </div>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <CampusLocationInput
              idPrefix="lost-loc"
              campusZone={campusZone}
              customSpot={customSpot}
              onZoneChange={setCampusZone}
              onCustomSpotChange={setCustomSpot}
              zoneLabel="Where did you last have it?"
            />

            <div className="space-y-1.5">
              <label
                htmlFor="lost-occurred-at"
                className="block text-sm font-medium text-[#102421]"
              >
                Approximate date and time
              </label>
              <input
                id="lost-occurred-at"
                type="datetime-local"
                value={occurredAtLocal}
                onChange={(e) => setOccurredAtLocal(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 font-mono text-sm text-[#102421] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
              />
              <p className="text-xs text-[#4A615D]">
                An approximate time is completely fine.
              </p>
            </div>
          </>
        ) : null}

        {step === 3 ? (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="lost-brand"
                  className="block text-xs font-medium text-[#102421]"
                >
                  Brand (optional)
                </label>
                <input
                  id="lost-brand"
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  maxLength={80}
                  placeholder="e.g., Casio, Sony, Apple"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lost-color"
                  className="block text-xs font-medium text-[#102421]"
                >
                  Main color(s) (optional)
                </label>
                <input
                  id="lost-color"
                  type="text"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  maxLength={80}
                  placeholder="e.g., Silver, Black"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="lost-model"
                  className="block text-xs font-medium text-[#102421]"
                >
                  Model (optional)
                </label>
                <input
                  id="lost-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  maxLength={80}
                  placeholder="e.g., A158W, WH-1000XM5"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lost-material"
                  className="block text-xs font-medium text-[#102421]"
                >
                  Material (optional)
                </label>
                <input
                  id="lost-material"
                  type="text"
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  maxLength={80}
                  placeholder="e.g., Stainless steel, leather"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lost-distinctive"
                className="block text-sm font-medium text-[#102421]"
              >
                Distinctive marks or accessories (optional)
              </label>
              <input
                id="lost-distinctive"
                type="text"
                value={distinctiveMarks}
                onChange={(e) => setDistinctiveMarks(e.target.value)}
                maxLength={300}
                placeholder="e.g., Small scratch on clasp, blue keychain attached"
                className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
              />
            </div>

            <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-4 space-y-3">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[#102421]">
                  Private proof of ownership (optional)
                </h2>
                <p className="text-xs text-[#4A615D]">
                  Only you can see this. It helps verify the item if someone finds it.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lost-private-prompt"
                  className="block text-xs font-medium text-[#102421]"
                >
                  What is this detail about?
                </label>
                <input
                  id="lost-private-prompt"
                  type="text"
                  value={privatePrompt}
                  onChange={(e) => setPrivatePrompt(e.target.value)}
                  maxLength={120}
                  placeholder="e.g., Something inside the case, or lockscreen wallpaper"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lost-private-secret"
                  className="block text-xs font-medium text-[#102421]"
                >
                  Private detail
                </label>
                <input
                  id="lost-private-secret"
                  type="text"
                  value={privateSecret}
                  onChange={(e) => setPrivateSecret(e.target.value)}
                  maxLength={500}
                  placeholder="e.g., Blue braided USB-C cable inside pocket"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#EDF2F0] pt-4 text-xs text-[#4A615D] space-y-1">
              <p className="font-semibold text-[#102421]">Ready to submit:</p>
              <p>
                {title.trim()} · {USER_CATEGORY_LABELS[categoryHint]} ·{' '}
                {buildVenueLabel(campusZone, customSpot)}
                {photos.length > 0
                  ? ` · ${photos.length} photo attached`
                  : ' · Zero-photo matching'}
              </p>
            </div>
          </>
        ) : null}

        {stepError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
              aria-hidden="true"
            />
            <span>{stepError}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s - 1) as 1 | 2)}
              className="min-h-[44px] whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-4 py-2.5 text-sm font-medium text-[#102421] hover:bg-[#F7F9F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              Previous
            </button>
          ) : (
            <span />
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex min-h-[48px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#087F73] px-6 py-3 text-sm font-semibold text-white hover:bg-[#06665C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              <span>Continue</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : !user ? (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={signingIn}
              className="inline-flex min-h-[48px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#087F73] px-6 py-3 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>{signingIn ? 'Signing in…' : 'Sign in with Google to submit'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitting}
              className="inline-flex min-h-[48px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#087F73] px-6 py-3 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              <span>{submitting ? 'Submitting…' : 'Submit report'}</span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
