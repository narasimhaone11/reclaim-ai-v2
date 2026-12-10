import { useReportPhotoUploads } from './useReportPhotoUploads.ts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Lock,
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

interface FoundItemFlowProps {
  onNavigate: (route: AppRouteId) => void;
  onReportCreated: () => void;
}

const STORAGE_PRESETS = [
  'Keeping it with me',
  'Security Office',
  'Library Front Desk',
  'Student Center Desk',
  'Other safe spot',
] as const;

function defaultLocalDateTime(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function FoundItemFlow({ onNavigate, onReportCreated }: FoundItemFlowProps) {
  const { user, signingIn, signInWithGoogle, getIdToken } = useAuth();

  const [photos, setPhotos] = useState<StagedPhoto[]>([]);
  const [zeroPhotoChosen, setZeroPhotoChosen] = useState(false);
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false);
  const [aiStatusNote, setAiStatusNote] = useState<string | null>(null);
  const [analysisAttempt, setAnalysisAttempt] = useState(0);
  const [analysisFailed, setAnalysisFailed] = useState(false);
  const uploadPhotos = useReportPhotoUploads();
  const submitKey = useRef<string>(null);
  const submissionInFlight = useRef(false);
  const [investigationDelayed, setInvestigationDelayed] = useState(false);

  const [categoryHint, setCategoryHint] = useState<ItemCategory>('electronics');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  // Editable AI-assisted structured traits
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [primaryColor, setPrimaryColor] = useState('');
  const [material, setMaterial] = useState('');
  const [distinctiveMarks, setDistinctiveMarks] = useState('');

  const [campusZone, setCampusZone] = useState<CampusZone>('Library');
  const [customSpot, setCustomSpot] = useState('');
  const [occurredAtLocal, setOccurredAtLocal] = useState(defaultLocalDateTime);

  const [privateDetail, setPrivateDetail] = useState('');
  const [storagePreset, setStoragePreset] = useState<string>('Security Office');
  const [customStorage, setCustomStorage] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const resolvedStorageLocation =
    storagePreset === 'Other safe spot'
      ? customStorage.trim() || 'Safe storage'
      : storagePreset;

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
            'Item details identified from your photo. Check and adjust any field below.',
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

  const handleContinueWithoutPhoto = () => {
    setPhotos([]);
    setZeroPhotoChosen(true);
    setAiStatusNote(null);
    document.getElementById('found-title')?.focus();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (title.trim().length < VALIDATION_LIMITS.TITLE_MIN) {
      setFormError('Please enter a short item name (at least 3 characters).');
      return;
    }
    if (description.trim().length < VALIDATION_LIMITS.DESCRIPTION_MIN) {
      setFormError('Please add a brief description (at least 15 characters).');
      return;
    }
    if (campusZone === 'Other' && customSpot.trim().length < 2) {
      setFormError('Please enter where you found the item.');
      return;
    }
    if (!occurredAtLocal || Number.isNaN(Date.parse(occurredAtLocal))) {
      setFormError('Please choose an approximate date and time.');
      return;
    }
    if (storagePreset === 'Other safe spot' && customStorage.trim().length < 2) {
      setFormError('Please enter where the item is safely stored.');
      return;
    }
    if (
      privateDetail.trim().length > 0 &&
      privateDetail.trim().length < VALIDATION_LIMITS.CONFIDENTIAL_CLUE_MIN
    ) {
      setFormError('Confidential detail must be at least 5 characters, or leave it blank.');
      return;
    }

    if (!user) {
      setFormError('Please sign in with Google to submit your found item report.');
      return;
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

      const confidentialClues = privateDetail.trim()
        ? [
            {
              promptHint: 'Private distinguishing detail',
              secretDetail: privateDetail.trim(),
            },
          ]
        : [];

      const fullDescription = distinctiveMarks.trim()
        ? `${description.trim()}\nVisible features: ${distinctiveMarks.trim()}`
        : description.trim();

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
        type: 'found',
        title: title.trim(),
        description: fullDescription.slice(0, VALIDATION_LIMITS.DESCRIPTION_MAX),
        categoryHint,
        occurredAt: new Date(occurredAtLocal).toISOString(),
        location: {
          campusZone,
          venueLabel: buildVenueLabel(campusZone, customSpot),
          cityOrArea: 'Campus',
        },
        storageLocation: resolvedStorageLocation,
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
      setFormError(
        err instanceof Error ? err.message : 'Unable to save found item report.',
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
              Item reported.
            </h1>
            {investigationDelayed ? (
              <p className="text-sm text-[#4A615D]">
                Your report is saved. You can start the search from My Reports.
              </p>
            ) : null}
            <p className="text-sm text-[#4A615D]">
              Keep the item at {resolvedStorageLocation}. Private photos and confidential clues stay protected.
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
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-[#4A615D] hover:text-[#102421]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Home</span>
        </button>
        <h1 className="text-2xl font-bold tracking-tight text-[#102421]">
          I found something
        </h1>
        <p className="text-sm text-[#4A615D]">
          Take a quick photo to auto-fill details, or describe it manually.
        </p>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-6">
        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-5">
          <PrivatePhotoUploader
            photos={photos}
            onChange={setPhotos}
            maxPhotos={3}
            preferCameraPrimary
            isSensitiveDocument={categoryHint === 'documents_id'}
            optionalNote="Take or upload 1–3 photos (recommended for faster matching)"
          />

          {photos.length === 0 && !zeroPhotoChosen ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EDF2F0] bg-[#F7F9F8] px-4 py-2.5">
              <p className="text-xs text-[#4A615D]">
                Photos stay private until handover. Prefer not to attach one?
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
                htmlFor="found-category"
                className="block text-sm font-medium text-[#102421]"
              >
                Category
              </label>
              <select
                id="found-category"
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
                htmlFor="found-title"
                className="block text-sm font-medium text-[#102421]"
              >
                Item name
              </label>
              <input
                id="found-title"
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
              htmlFor="found-description"
              className="block text-sm font-medium text-[#102421]"
            >
              Short shareable description
            </label>
            <textarea
              id="found-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={VALIDATION_LIMITS.DESCRIPTION_MAX}
              placeholder="e.g., Found a silver watch with a dark strap left near the reading desk."
              className="w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
            />
            <p className="text-xs text-[#4A615D]">
              Avoid typing ID numbers, card numbers, or private contents here.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="found-brand"
                className="block text-xs font-medium text-[#102421]"
              >
                Brand (optional)
              </label>
              <input
                id="found-brand"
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
                htmlFor="found-color"
                className="block text-xs font-medium text-[#102421]"
              >
                Main color(s) (optional)
              </label>
              <input
                id="found-color"
                type="text"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                maxLength={80}
                placeholder="e.g., Silver, Black"
                className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label
                htmlFor="found-model"
                className="block text-xs font-medium text-[#102421]"
              >
                Model (optional)
              </label>
              <input
                id="found-model"
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                maxLength={80}
                placeholder="If visible"
                className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="found-material"
                className="block text-xs font-medium text-[#102421]"
              >
                Material (optional)
              </label>
              <input
                id="found-material"
                type="text"
                value={material}
                onChange={(e) => setMaterial(e.target.value)}
                maxLength={80}
                placeholder="e.g., Metal, silicone"
                className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="found-distinctive"
                className="block text-xs font-medium text-[#102421]"
              >
                Visible marks (optional)
              </label>
              <input
                id="found-distinctive"
                type="text"
                value={distinctiveMarks}
                onChange={(e) => setDistinctiveMarks(e.target.value)}
                maxLength={240}
                placeholder="e.g., Scratches, sticker"
                className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
              />
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-5">
          <CampusLocationInput
            idPrefix="found-loc"
            campusZone={campusZone}
            customSpot={customSpot}
            onZoneChange={setCampusZone}
            onCustomSpotChange={setCustomSpot}
            zoneLabel="Discovery location"
          />

          <div className="space-y-1.5">
            <label
              htmlFor="found-occurred-at"
              className="block text-sm font-medium text-[#102421]"
            >
              Approximate date and time found
            </label>
            <input
              id="found-occurred-at"
              type="datetime-local"
              value={occurredAtLocal}
              onChange={(e) => setOccurredAtLocal(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 font-mono text-sm text-[#102421] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
            />
          </div>
        </section>

        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-5">
          <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
              <label
                htmlFor="found-private-detail"
                className="text-sm font-semibold text-[#102421]"
              >
                Private identifying details
              </label>
            </div>
            <p className="text-xs text-[#4A615D]">
              These details help us verify the real owner.
            </p>
            <input
              id="found-private-detail"
              type="text"
              value={privateDetail}
              onChange={(e) => setPrivateDetail(e.target.value)}
              maxLength={500}
              placeholder="e.g., Blue NASA sticker inside the lid, or initials J.K. on inner tag"
              className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
            />
          </div>

          <div className="space-y-2.5">
            <span
              id="found-storage-label"
              className="block text-sm font-medium text-[#102421]"
            >
              Safe storage or collection location
            </span>
            <div
              role="radiogroup"
              aria-labelledby="found-storage-label"
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              {STORAGE_PRESETS.map((option) => {
                const selected = storagePreset === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setStoragePreset(option)}
                    className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73] ${
                      selected
                        ? 'border-[#087F73] bg-[#E9F5F3] text-[#087F73] font-semibold'
                        : 'border-[#DCE4E1] bg-white text-[#102421] hover:bg-[#F7F9F8]'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>

            {storagePreset === 'Other safe spot' ? (
              <div className="pt-1">
                <label htmlFor="found-custom-storage" className="sr-only">
                  Custom collection location
                </label>
                <input
                  id="found-custom-storage"
                  type="text"
                  value={customStorage}
                  onChange={(e) => setCustomStorage(e.target.value)}
                  maxLength={140}
                  placeholder="e.g., Hostel warden office"
                  className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none"
                />
              </div>
            ) : null}
          </div>
        </section>

        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
              aria-hidden="true"
            />
            <span>{formError}</span>
          </div>
        ) : null}

        <div className="flex justify-end">
          {!user ? (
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
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[48px] items-center justify-center whitespace-nowrap rounded-xl bg-[#087F73] px-6 py-3 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              {submitting ? 'Submitting…' : 'Submit found item'}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
