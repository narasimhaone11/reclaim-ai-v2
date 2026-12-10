import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  HelpCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import {
  fetchReportInvestigation,
  submitReportClarification,
  uploadPrivateMedia,
} from '../../services/apiClient.ts';
import type { CaseState } from '../../shared/constants/domain.ts';
import type {
  Report,
  ReportInvestigationView,
} from '../../shared/types/domain.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';
import {
  formatAgentLabelForUser,
  formatFriendlyDate,
} from '../../shared/utils/reportLabels.ts';
import {
  PrivatePhotoUploader,
  type StagedPhoto,
} from '../forms/PrivatePhotoUploader.tsx';

interface InvestigationProgressProps {
  report: Report;
  onNavigate: (route: AppRouteId) => void;
  onClarificationSubmitted: () => void;
}

const LIFECYCLE_STEPS: Array<{ id: string; label: string }> = [
  { id: 'submitted', label: 'Report submitted' },
  { id: 'analyzed', label: 'Item analyzed' },
  { id: 'searching', label: 'Searching for matches' },
  { id: 'matched', label: 'Possible match found' },
  { id: 'verifying', label: 'Ownership verification' },
  { id: 'handover', label: 'Ready for collection' },
  { id: 'recovered', label: 'Recovered' },
];

function computeReachedStepIndex(
  report: Report,
  view: ReportInvestigationView | null,
): number {
  const caseState: CaseState | undefined = view?.caseState;
  if (report.status === 'reunited' || caseState === 'RECOVERED') return 6;
  if (
    report.status === 'verified' ||
    report.status === 'handover_scheduled' ||
    caseState === 'HANDOVER_AUTHORIZED'
  ) {
    return 5;
  }
  if (
    report.status === 'verification_pending' ||
    report.status === 'under_review' ||
    caseState === 'VERIFYING' ||
    caseState === 'UNDER_REVIEW'
  ) {
    return 4;
  }
  if (
    report.status === 'matched' ||
    caseState === 'POTENTIAL_MATCH' ||
    (view?.activeMatchCount ?? 0) > 0
  ) {
    return 3;
  }
  if (
    caseState === 'SEARCHING' ||
    caseState === 'AWAITING_EVIDENCE' ||
    view?.job?.status === 'searching' ||
    view?.job?.status === 'no_match_yet' ||
    view?.job?.status === 'awaiting_evidence'
  ) {
    return 2;
  }
  if (caseState === 'ANALYZING' || view?.job?.status === 'analyzing') {
    return 1;
  }
  return 0;
}

export function InvestigationProgress({
  report,
  onNavigate,
  onClarificationSubmitted,
}: InvestigationProgressProps) {
  const { getIdToken } = useAuth();
  const [view, setView] = useState<ReportInvestigationView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [answerText, setAnswerText] = useState('');
  const [stagedPhotos, setStagedPhotos] = useState<StagedPhoto[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void (async () => {
      try {
        const token = await getIdToken();
        if (!token || cancelled) return;
        const data = await fetchReportInvestigation(token, report.id);
        if (!cancelled) {
          setView(data);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Unable to load investigation progress.',
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [report.id, report.updatedAt, getIdToken]);

  const submitFollowUp = async (dontRemember: boolean) => {
    setSubmitError(null);
    setSubmitSuccess(null);

    if (!dontRemember && answerText.trim().length < 2 && stagedPhotos.length === 0) {
      setSubmitError(
        'Please share a quick detail, attach a photo, or choose "I don\'t remember".',
      );
      return;
    }

    setSubmitting(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');

      const mediaIds: string[] = [];
      for (const photo of stagedPhotos) {
        if (photo.uploadedMediaId) {
          mediaIds.push(photo.uploadedMediaId);
        } else {
          const uploaded = await uploadPrivateMedia(token, photo.payload);
          mediaIds.push(uploaded.mediaId);
        }
      }

      const res = await submitReportClarification(token, report.id, {
        ...(answerText.trim() ? { textAnswer: answerText.trim() } : {}),
        mediaIds,
        dontRemember,
      });

      setAnswerText('');
      setStagedPhotos([]);
      setSubmitSuccess(
        dontRemember
          ? 'Got it — we will keep searching with the details you already shared.'
          : 'Details saved and matches reassessed.',
      );

      const refreshed = await fetchReportInvestigation(token, report.id);
      setView({
        ...refreshed,
        clarification: res.clarification,
        job: res.job,
      });
      onClarificationSubmitted();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to save details right now.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitFollowUp(false);
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-4 text-xs text-[#4A615D]">
        Checking investigation progress…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-4 text-xs text-[#4A615D]">
        {loadError}
      </div>
    );
  }

  const reachedIdx = computeReachedStepIndex(report, view);
  const isClosed = report.status === 'closed';
  const isRecovered = report.status === 'reunited';
  const showSearchingNotice =
    !isClosed &&
    !isRecovered &&
    (view?.activeMatchCount ?? 0) === 0 &&
    view?.clarification?.status !== 'awaiting_response';
  const needsClarification =
    !isClosed &&
    !isRecovered &&
    view?.clarification?.status === 'awaiting_response';

  return (
    <div className="space-y-4">
      {/* Compact Lifecycle Progress */}
      <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#102421]">
            Investigation progress
          </p>
          {(view?.activeMatchCount ?? 0) > 0 && !isClosed ? (
            <button
              type="button"
              onClick={() => onNavigate('matches')}
              className="inline-flex min-h-[32px] items-center gap-1 text-xs font-semibold text-[#087F73] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              <span>
                View {view?.activeMatchCount} possible{' '}
                {view?.activeMatchCount === 1 ? 'match' : 'matches'}
              </span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {LIFECYCLE_STEPS.map((step, idx) => {
            const completed = idx <= reachedIdx;
            const current = idx === reachedIdx && !isClosed && !isRecovered;
            return (
              <li
                key={step.id}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                  current
                    ? 'border-[#087F73] bg-white font-semibold text-[#102421]'
                    : completed
                      ? 'border-[#CBE6E1] bg-white text-[#102421]'
                      : 'border-[#E6ECEA] bg-[#F7F9F8] text-[#4A615D]'
                }`}
              >
                {completed ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0 text-[#087F73]"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle
                    className="h-3.5 w-3.5 shrink-0 text-[#CBD7D3]"
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{step.label}</span>
              </li>
            );
          })}
        </ol>

        {showSearchingNotice ? (
          <p className="flex items-center gap-1.5 text-xs text-[#4A615D]">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[#087F73]" aria-hidden="true" />
            <span>
              We&apos;re still looking. We&apos;ll notify you when we find a possible match.
            </span>
          </p>
        ) : null}

        {isClosed ? (
          <p className="text-xs text-[#4A615D]">
            This report is closed and no longer active in matching.
          </p>
        ) : null}
      </div>

      {/* Inline Adaptive Follow-Up Question */}
      {needsClarification && view?.clarification ? (
        <form
          onSubmit={handleFormSubmit}
          className="rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-4 space-y-3"
        >
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#102421]">
              <HelpCircle className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
              <span>Quick detail needed to narrow down matches</span>
            </p>
            <p className="text-xs text-[#4A615D]">
              {view.clarification.reasonSummary}
            </p>
          </div>

          <ul className="space-y-1 text-xs font-medium text-[#102421]">
            {view.clarification.questions.map((q, idx) => (
              <li key={idx}>{q}</li>
            ))}
          </ul>

          <div className="space-y-1.5">
            <label
              htmlFor={`clarify-answer-${report.id}`}
              className="block text-xs font-medium text-[#102421]"
            >
              Your answer (optional if attaching a photo)
            </label>
            <textarea
              id={`clarify-answer-${report.id}`}
              rows={2}
              maxLength={800}
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              placeholder="Share any brand, cap/lid style, stickers, scratches, or markings you remember"
              className="w-full rounded-xl border border-[#CBD7D3] bg-white px-3 py-2 text-sm text-[#102421] focus:border-[#087F73] focus:outline-none"
            />
          </div>

          <PrivatePhotoUploader
            photos={stagedPhotos}
            onChange={setStagedPhotos}
            maxPhotos={2}
            optionalNote="Add a photo if you have one (optional)"
          />

          {submitError ? (
            <p role="alert" className="text-xs text-red-700">
              {submitError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitFollowUp(true)}
              className="min-h-[40px] rounded-xl border border-[#CBD7D3] bg-white px-4 py-2 text-xs font-medium text-[#102421] hover:bg-[#F7F9F8] disabled:opacity-60"
            >
              I don&apos;t remember
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] rounded-xl bg-[#087F73] px-4 py-2 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-60"
            >
              {submitting ? 'Updating…' : 'Submit details'}
            </button>
          </div>
        </form>
      ) : null}

      {submitSuccess ? (
        <p className="text-xs font-medium text-[#087F73]">{submitSuccess}</p>
      ) : null}

      {/* Optional Collapsible Investigation Details */}
      {view && view.events.length > 0 ? (
        <details className="rounded-xl border border-[#DCE4E1] bg-white px-4 py-3 text-xs">
          <summary className="cursor-pointer font-medium text-[#4A615D] hover:text-[#102421]">
            Investigation Details ({view.events.length})
          </summary>
          <ul className="mt-3 space-y-2 border-t border-[#EDF2F0] pt-3">
            {view.events.map((ev) => (
              <li
                key={ev.id}
                className="flex flex-col gap-0.5 border-b border-[#F3F6F5] pb-2 last:border-b-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#102421]">
                    {formatAgentLabelForUser(ev.agent)} ·{' '}
                    <span className="font-normal text-[#4A615D]">
                      {ev.action.replace(/_/g, ' ')}
                    </span>
                  </span>
                  <span className="text-[#4A615D]">
                    {formatFriendlyDate(ev.createdAt)}
                  </span>
                </div>
                <p className="text-[#4A615D]">{ev.summary}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
