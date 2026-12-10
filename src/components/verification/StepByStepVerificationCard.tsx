import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import { APP_SUPPORT } from '../../shared/constants/support.ts';
import type {
  VerificationAnswerSubmission,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import { formatFriendlyDate } from '../../shared/utils/reportLabels.ts';
import {
  PrivatePhotoUploader,
  type StagedPhoto,
} from '../forms/PrivatePhotoUploader.tsx';

interface StepByStepVerificationCardProps {
  itemTitle: string;
  claim: VerificationChallenge | undefined;
  isBusy: boolean;
  onStartVerification: () => Promise<void>;
  onSubmitStep: (
    claim: VerificationChallenge,
    answers: VerificationAnswerSubmission[],
    photos: StagedPhoto[],
  ) => Promise<void>;
  onEscalateClaim: (claim: VerificationChallenge, reason: string) => Promise<void>;
}

export function StepByStepVerificationCard({
  itemTitle,
  claim,
  isBusy,
  onStartVerification,
  onSubmitStep,
  onEscalateClaim,
}: StepByStepVerificationCardProps) {
  const [answerDraft, setAnswerDraft] = useState('');
  const [dontRemember, setDontRemember] = useState(false);
  const [supportingPhotos, setSupportingPhotos] = useState<StagedPhoto[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [escalateReason, setEscalateReason] = useState('');

  const questions = claim?.questions ?? [];
  const safeStepIdx =
    questions.length > 0
      ? Math.min(Math.max(0, claim?.currentStepIndex ?? 0), questions.length - 1)
      : 0;
  const activeQuestion = questions[safeStepIdx];

  useEffect(() => {
    if (!claim || !activeQuestion) {
      setAnswerDraft('');
      setDontRemember(false);
      return;
    }
    const existing = claim.submittedAnswers?.find(
      (a) => a.questionId === activeQuestion.questionId,
    );
    if (claim.status === 'failed') {
      setAnswerDraft('');
      setDontRemember(false);
    } else if (existing) {
      setAnswerDraft(existing.answer ?? '');
      setDontRemember(Boolean(existing.dontRemember));
    } else {
      setAnswerDraft('');
      setDontRemember(false);
    }
    setLocalError(null);
  }, [claim?.id, claim?.currentStepIndex, claim?.status, claim?.updatedAt, activeQuestion?.questionId]);

  if (!claim) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE4E1] bg-white p-4">
        <div className="space-y-0.5">
          <p className="font-semibold text-[#102421]">Verify your ownership</p>
          <p className="text-xs text-[#4A615D]">
            Answer quick private questions one step at a time to claim {itemTitle}.
          </p>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void onStartVerification()}
          className="min-h-[44px] whitespace-nowrap rounded-xl bg-[#087F73] px-4 py-2 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
        >
          {isBusy ? 'Preparing…' : 'Start verification'}
        </button>
      </div>
    );
  }

  if (claim.status === 'locked') {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900 space-y-2.5">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 font-semibold">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Additional verification is required.</span>
          </p>
          <p>
            Automated verification is paused after {claim.attemptCount} attempts. Request a manual review or contact campus support at {APP_SUPPORT.email}.
          </p>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={() =>
            void onEscalateClaim(
              claim,
              'Claimant requested staff review after reaching verification attempt limit.',
            )
          }
          className="min-h-[40px] whitespace-nowrap rounded-xl border border-red-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60"
        >
          {isBusy ? 'Sending…' : 'Request staff review'}
        </button>
      </div>
    );
  }

  if (claim.status === 'awaiting_review' || claim.status === 'escalated') {
    return (
      <div className="rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-4 text-xs text-[#102421] space-y-1.5">
        <p className="inline-flex items-center gap-1.5 font-semibold text-[#D97706]">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Your claim is under review.</span>
        </p>
        <p className="text-[#4A615D]">
          The finder or campus staff are reviewing your details and will notify you once collection is ready.
        </p>
      </div>
    );
  }

  if (claim.status === 'passed') {
    return (
      <div className="rounded-xl border border-[#CBE6E1] bg-white p-4 text-xs text-[#102421] space-y-1.5">
        <p className="inline-flex items-center gap-1.5 font-semibold text-[#087F73]">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          <span>Details submitted — awaiting finder or staff approval</span>
        </p>
        <p className="text-[#4A615D]">
          You will receive a notification with the collection location and your private 6-digit recovery code once approved.
        </p>
      </div>
    );
  }

  if (claim.status === 'rejected' || claim.status === 'cancelled' || claim.status === 'expired') {
    return (
      <div className="rounded-xl border border-[#DCE4E1] bg-white p-4 text-xs text-[#4A615D] space-y-1">
        <p className="font-semibold text-[#102421]">Claim closed</p>
        <p>This claim is no longer active.</p>
      </div>
    );
  }

  const cooldownActive =
    claim.status === 'failed' &&
    Boolean(claim.cooldownUntil) &&
    Date.parse(claim.cooldownUntil!) > Date.now();

  const handleContinue = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    if (!activeQuestion) return;

    const trimmed = answerDraft.trim();
    if (!dontRemember && trimmed.length < 2) {
      setLocalError(
        'Enter a brief detail or choose "I don\'t remember" to continue.',
      );
      return;
    }

    await onSubmitStep(
      claim,
      [
        {
          questionId: activeQuestion.questionId,
          answer: dontRemember ? '' : trimmed,
          dontRemember,
        },
      ],
      supportingPhotos,
    );
    setSupportingPhotos([]);
  };

  const handleEscalateSubmit = async () => {
    setLocalError(null);
    await onEscalateClaim(
      claim,
      escalateReason.trim() || 'Claimant requested manual ownership verification.',
    );
    setEscalateOpen(false);
    setEscalateReason('');
  };

  return (
    <form
      onSubmit={(e) => void handleContinue(e)}
      className="rounded-xl border border-[#DCE4E1] bg-white p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-[#087F73]">
            Question {safeStepIdx + 1} of {Math.max(1, questions.length)}
          </p>
          <p className="text-sm font-semibold text-[#102421]">{itemTitle}</p>
        </div>
        <span className="font-mono text-xs text-[#4A615D]">
          Attempts: {claim.attemptCount}/{claim.maxAttempts}
        </span>
      </div>

      {claim.status === 'failed' ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-3 text-xs text-[#102421]"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-semibold">We couldn&apos;t confirm ownership yet.</p>
            <p className="text-[#4A615D]">
              {cooldownActive && claim.cooldownUntil
                ? `Please wait until ${formatFriendlyDate(claim.cooldownUntil)} before trying again.`
                : 'Try recalling another private detail or request a manual review below.'}
            </p>
          </div>
        </div>
      ) : null}

      {claim.status === 'additional_evidence_required' ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-3 text-xs text-[#102421]"
        >
          <ShieldAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-semibold">Additional verification is required.</p>
            <p className="text-[#4A615D]">
              {claim.reviewerNotes
                ? claim.reviewerNotes
                : 'Share another private detail or attach supporting proof (such as an earlier photo or receipt).'}
            </p>
          </div>
        </div>
      ) : null}

      {activeQuestion ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor={`step-answer-${claim.id}-${activeQuestion.questionId}`}
              className="block text-sm font-medium text-[#102421]"
            >
              {activeQuestion.prompt}
            </label>
            <input
              id={`step-answer-${claim.id}-${activeQuestion.questionId}`}
              type="text"
              value={dontRemember ? '' : answerDraft}
              disabled={dontRemember || isBusy || cooldownActive}
              onChange={(e) => setAnswerDraft(e.target.value)}
              maxLength={500}
              placeholder={
                dontRemember
                  ? 'Marked as "I don\'t remember"'
                  : 'Type what you remember about this detail'
              }
              className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] placeholder:text-[#7B8E8A] disabled:bg-[#F7F9F8] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
            />
          </div>

          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] px-3 py-2 text-xs font-medium text-[#102421]">
            <input
              type="checkbox"
              checked={dontRemember}
              disabled={isBusy || cooldownActive}
              onChange={(e) => setDontRemember(e.target.checked)}
              className="h-4 w-4 rounded border-[#CBD7D3] accent-[#087F73]"
            />
            <span>I don&apos;t remember</span>
          </label>
        </div>
      ) : null}

      <div className="border-t border-[#EDF2F0] pt-3">
        <PrivatePhotoUploader
          photos={supportingPhotos}
          onChange={setSupportingPhotos}
          maxPhotos={2}
          optionalNote="Optional supporting proof (photo, receipt, or box)"
        />
      </div>

      {localError ? (
        <p role="alert" className="text-xs font-medium text-red-700">
          {localError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {claim.status === 'failed' || claim.attemptCount > 0 ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setEscalateOpen((prev) => !prev)}
            className="min-h-[40px] whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-xs font-medium text-[#4A615D] hover:bg-[#F7F9F8]"
          >
            Request manual review
          </button>
        ) : (
          <span className="text-xs text-[#4A615D]">
            Your answers stay private to the investigation.
          </span>
        )}

        <button
          type="submit"
          disabled={isBusy || cooldownActive}
          className="min-h-[44px] whitespace-nowrap rounded-xl bg-[#087F73] px-5 py-2 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
        >
          {isBusy ? 'Saving…' : 'Continue'}
        </button>
      </div>

      {escalateOpen ? (
        <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-3 space-y-2">
          <label
            htmlFor={`escalate-note-${claim.id}`}
            className="block text-xs font-medium text-[#102421]"
          >
            Note for campus staff (optional)
          </label>
          <input
            id={`escalate-note-${claim.id}`}
            type="text"
            value={escalateReason}
            onChange={(e) => setEscalateReason(e.target.value)}
            maxLength={300}
            placeholder="Explain why you need manual verification"
            className="min-h-[40px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3 py-2 text-xs text-[#102421] focus:border-[#087F73] focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEscalateOpen(false)}
              className="min-h-[36px] rounded-xl px-3 text-xs font-medium text-[#4A615D] hover:bg-white"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleEscalateSubmit()}
              className="min-h-[36px] rounded-xl bg-[#D97706] px-3.5 text-xs font-semibold text-white hover:bg-[#B45309] disabled:opacity-60"
            >
              Send for staff review
            </button>
          </div>
        </div>
      ) : null}
    </form>
  );
}
