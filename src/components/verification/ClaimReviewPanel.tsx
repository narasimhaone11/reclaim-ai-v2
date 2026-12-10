import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { VerificationChallenge } from '../../shared/types/domain.ts';
import {
  formatAssessmentOutcomeForUser,
  formatClaimStatusForUser,
  formatRecommendedActionForUser,
} from '../../shared/utils/reportLabels.ts';
import { PrivatePhotoThumb } from '../ui/PrivatePhotoThumb.tsx';

interface ClaimReviewPanelProps {
  matchId: string;
  itemTitle: string;
  defaultLocation: string;
  claim: VerificationChallenge;
  competingClaimCount: number;
  isAdmin: boolean;
  isBusy: boolean;
  onApprove: (
    claim: VerificationChallenge,
    meetingLocation: string,
  ) => Promise<void>;
  onRequestAdditionalEvidence: (
    claim: VerificationChallenge,
    note: string,
    followUpQuestion: string,
  ) => Promise<void>;
  onReject: (claim: VerificationChallenge, reason: string) => Promise<void>;
  onEscalate: (claim: VerificationChallenge, reason: string) => Promise<void>;
}

export function ClaimReviewPanel({
  matchId,
  itemTitle,
  defaultLocation,
  claim,
  competingClaimCount,
  isAdmin,
  isBusy,
  onApprove,
  onRequestAdditionalEvidence,
  onReject,
  onEscalate,
}: ClaimReviewPanelProps) {
  const [collectionLocation, setCollectionLocation] = useState(defaultLocation);
  const [reviewerNote, setReviewerNote] = useState('');
  const [followUpQuestion, setFollowUpQuestion] = useState('');
  const [actionMode, setActionMode] = useState<
    null | 'request_evidence' | 'reject' | 'escalate'
  >(null);

  const isClosed = ['approved', 'admin_override', 'rejected', 'cancelled', 'expired'].includes(
    claim.status,
  );
  const blockedForNonAdmin =
    !isAdmin &&
    (Boolean(claim.requiresAdminApproval) ||
      claim.status === 'locked' ||
      claim.status === 'escalated');

  const questionById = new Map(claim.questions.map((q) => [q.questionId, q.prompt]));

  return (
    <div className="rounded-xl border border-[#CBE6E1] bg-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-sm font-semibold text-[#102421]">
            Claim verification review · {itemTitle}
          </p>
          <p className="text-xs font-medium text-[#087F73]">
            Status: {formatClaimStatusForUser(claim.status, 'reviewer')}
          </p>
        </div>

        {typeof claim.confidenceScore === 'number' ? (
          <span className="font-mono text-xs font-semibold text-[#102421]">
            Confidence: {claim.confidenceScore}%
          </span>
        ) : null}
      </div>

      {competingClaimCount > 0 ? (
        <div className="flex items-start gap-2 rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-3 text-xs text-[#102421]">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
            aria-hidden="true"
          />
          <span>
            {competingClaimCount} other claim{competingClaimCount === 1 ? '' : 's'} exist for this found item. Only one claimant can be approved for collection.
          </span>
        </div>
      ) : null}

      {(claim.highValueReviewRequired ||
        (claim.fraudFlags && claim.fraudFlags.length > 0)) && (
        <div className="flex items-start gap-2 rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-3 text-xs text-[#102421]">
          <ShieldAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-semibold text-[#D97706]">Extra verification check</p>
            <p className="text-[#4A615D]">
              {claim.highValueReviewRequired
                ? 'High-value category requires careful staff review before release.'
                : 'Flagged for careful verification before handover.'}
            </p>
          </div>
        </div>
      )}

      {/* Privacy-safe AI assessment summary */}
      <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-3.5 space-y-1.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#102421]">
            <FileCheck2 className="h-3.5 w-3.5 text-[#087F73]" aria-hidden="true" />
            <span>{formatAssessmentOutcomeForUser(claim.assessmentOutcome)}</span>
          </span>
          <span className="text-[#4A615D]">
            Suggested: {formatRecommendedActionForUser(claim.recommendedAction)}
          </span>
        </div>
        {claim.evaluationRationale ? (
          <p className="text-[#4A615D]">{claim.evaluationRationale}</p>
        ) : null}
      </div>

      {/* Claimant submitted responses */}
      {claim.submittedAnswers.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#102421]">
            Submitted ownership answers
          </p>
          <ul className="space-y-2">
            {claim.submittedAnswers.map((ans) => (
              <li
                key={ans.questionId}
                className="rounded-xl border border-[#EDF2F0] bg-[#F7F9F8] p-3 text-xs space-y-1"
              >
                <p className="font-medium text-[#4A615D]">
                  {questionById.get(ans.questionId) ?? 'Verification question'}
                </p>
                <p className="text-[#102421]">
                  {ans.dontRemember ? (
                    <span className="italic text-[#4A615D]">
                      Claimant chose &ldquo;I don&apos;t remember&rdquo;
                    </span>
                  ) : (
                    ans.answer
                  )}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-[#4A615D]">
          Waiting for the claimant to answer the verification prompts.
        </p>
      )}

      {/* Supporting private media */}
      {claim.evidenceMediaIds.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[#102421]">
            Supporting evidence photos ({claim.evidenceMediaIds.length})
          </p>
          {isAdmin ? (
            <div className="flex flex-wrap gap-2">
              {claim.evidenceMediaIds.map((mId) => (
                <PrivatePhotoThumb
                  key={mId}
                  mediaId={mId}
                  category="other"
                  alt="Claimant supporting evidence"
                  className="h-16 w-16"
                />
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#4A615D]">
              Claimant attached {claim.evidenceMediaIds.length} private supporting photo
              {claim.evidenceMediaIds.length === 1 ? '' : 's'} (viewable by campus staff).
            </p>
          )}
        </div>
      ) : null}

      {!isClosed ? (
        <div className="space-y-3 border-t border-[#EDF2F0] pt-3">
          <div className="space-y-1">
            <label
              htmlFor={`collection-loc-${matchId}-${claim.id}`}
              className="block text-xs font-medium text-[#102421]"
            >
              Safe collection location
            </label>
            <input
              id={`collection-loc-${matchId}-${claim.id}`}
              type="text"
              value={collectionLocation}
              onChange={(e) => setCollectionLocation(e.target.value)}
              maxLength={180}
              placeholder="e.g., Campus Security Desk"
              className="min-h-[42px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3 py-2 text-xs text-[#102421] focus:border-[#087F73] focus:outline-none"
            />
          </div>

          {blockedForNonAdmin ? (
            <p className="text-xs font-medium text-[#D97706]">
              Staff review is required before this claim can be approved.
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy || blockedForNonAdmin}
              onClick={() =>
                void onApprove(
                  claim,
                  collectionLocation.trim() || defaultLocation || 'Campus Security Desk',
                )
              }
              className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#087F73] px-4 py-2 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isBusy ? 'Approving…' : 'Approve claim'}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                setActionMode(
                  actionMode === 'request_evidence' ? null : 'request_evidence',
                )
              }
              className="min-h-[42px] whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-xs font-medium text-[#102421] hover:bg-[#F7F9F8]"
            >
              Request additional evidence
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                setActionMode(actionMode === 'reject' ? null : 'reject')
              }
              className="min-h-[42px] whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
            >
              Reject claim
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                setActionMode(actionMode === 'escalate' ? null : 'escalate')
              }
              className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] px-3.5 py-2 text-xs font-medium text-[#D97706] hover:bg-[#FDEFC8]"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Escalate for review</span>
            </button>
          </div>

          {actionMode === 'request_evidence' ? (
            <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-3 space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor={`followup-q-${claim.id}`}
                  className="block text-xs font-medium text-[#102421]"
                >
                  Follow-up question for claimant (optional)
                </label>
                <input
                  id={`followup-q-${claim.id}`}
                  type="text"
                  value={followUpQuestion}
                  onChange={(e) => setFollowUpQuestion(e.target.value)}
                  maxLength={220}
                  placeholder="e.g., What wallpaper or lock-screen photo appears when powered on?"
                  className="min-h-[40px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3 py-2 text-xs text-[#102421] focus:border-[#087F73] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor={`req-note-${claim.id}`}
                  className="block text-xs font-medium text-[#102421]"
                >
                  Message to claimant (optional)
                </label>
                <input
                  id={`req-note-${claim.id}`}
                  type="text"
                  value={reviewerNote}
                  onChange={(e) => setReviewerNote(e.target.value)}
                  maxLength={300}
                  placeholder="Let them know what extra detail or proof would help"
                  className="min-h-[40px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3 py-2 text-xs text-[#102421] focus:border-[#087F73] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActionMode(null)}
                  className="min-h-[36px] rounded-xl px-3 text-xs font-medium text-[#4A615D]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    await onRequestAdditionalEvidence(
                      claim,
                      reviewerNote.trim(),
                      followUpQuestion.trim(),
                    );
                    setActionMode(null);
                    setReviewerNote('');
                    setFollowUpQuestion('');
                  }}
                  className="min-h-[36px] rounded-xl bg-[#087F73] px-3.5 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-60"
                >
                  Send request
                </button>
              </div>
            </div>
          ) : null}

          {actionMode === 'reject' ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor={`reject-reason-${claim.id}`}
                  className="block text-xs font-medium text-red-900"
                >
                  Reason for rejecting (optional)
                </label>
                <input
                  id={`reject-reason-${claim.id}`}
                  type="text"
                  value={reviewerNote}
                  onChange={(e) => setReviewerNote(e.target.value)}
                  maxLength={300}
                  placeholder="e.g., Details do not match this item"
                  className="min-h-[40px] w-full rounded-xl border border-red-200 bg-white px-3 py-2 text-xs text-[#102421] focus:border-red-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActionMode(null)}
                  className="min-h-[36px] rounded-xl px-3 text-xs font-medium text-[#4A615D]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    await onReject(claim, reviewerNote.trim());
                    setActionMode(null);
                    setReviewerNote('');
                  }}
                  className="min-h-[36px] rounded-xl bg-red-700 px-3.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
                >
                  Confirm reject
                </button>
              </div>
            </div>
          ) : null}

          {actionMode === 'escalate' ? (
            <div className="rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-3 space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor={`escalate-reason-${claim.id}`}
                  className="block text-xs font-medium text-[#102421]"
                >
                  Why does this need campus staff review?
                </label>
                <input
                  id={`escalate-reason-${claim.id}`}
                  type="text"
                  value={reviewerNote}
                  onChange={(e) => setReviewerNote(e.target.value)}
                  maxLength={300}
                  placeholder="e.g., Competing claims or high-value item needs staff verification"
                  className="min-h-[40px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3 py-2 text-xs text-[#102421] focus:border-[#087F73] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActionMode(null)}
                  className="min-h-[36px] rounded-xl px-3 text-xs font-medium text-[#4A615D]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    await onEscalate(
                      claim,
                      reviewerNote.trim() || 'Escalated by reviewer for staff check.',
                    );
                    setActionMode(null);
                    setReviewerNote('');
                  }}
                  className="min-h-[36px] rounded-xl bg-[#D97706] px-3.5 text-xs font-semibold text-white hover:bg-[#B45309] disabled:opacity-60"
                >
                  Escalate claim
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
