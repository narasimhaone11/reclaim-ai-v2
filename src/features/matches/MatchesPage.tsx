import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  LogIn,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import {
  approveClaimHandover,
  confirmRecoveryHandover,
  escalateClaimReview,
  fetchAgentEvents,
  fetchAgentJobs,
  fetchClaims,
  fetchMatches,
  fetchRecoveries,
  regenerateRecoveryHandoverCode,
  rejectClaimHandover,
  requestAdditionalClaimEvidence,
  revokeRecoveryHandover,
  startClaimVerification,
  submitClaimVerification,
  uploadPrivateMedia,
  verifyRecoveryHandoverCode,
} from '../../services/apiClient.ts';
import type {
  AgentActivityLog,
  HandoverRecord,
  Investigation,
  MatchCandidate,
  Report,
  VerificationAnswerSubmission,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';
import {
  formatFriendlyDate,
  formatMatchStatusForUser,
  formatMatchStrength,
} from '../../shared/utils/reportLabels.ts';
import type { StagedPhoto } from '../../components/forms/PrivatePhotoUploader.tsx';
import { HandoverStatusCards } from '../../components/recovery/HandoverStatusCards.tsx';
import { ClaimReviewPanel } from '../../components/verification/ClaimReviewPanel.tsx';
import { StepByStepVerificationCard } from '../../components/verification/StepByStepVerificationCard.tsx';
import { PrivatePhotoThumb } from '../../components/ui/PrivatePhotoThumb.tsx';

interface MatchesPageProps {
  reports: Report[];
  onNavigate: (route: AppRouteId) => void;
  onWorkspaceChanged?: () => void;
}

export function MatchesPage({
  reports,
  onNavigate,
  onWorkspaceChanged,
}: MatchesPageProps) {
  const { user, isAdmin, authReady, signingIn, signInWithGoogle, getIdToken } =
    useAuth();
  const [matches, setMatches] = useState<MatchCandidate[]>([]);
  const [claims, setClaims] = useState<VerificationChallenge[]>([]);
  const [recoveries, setRecoveries] = useState<HandoverRecord[]>([]);
  const [agentJobs, setAgentJobs] = useState<Investigation[]>([]);
  const [agentEvents, setAgentEvents] = useState<AgentActivityLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);

  // Interactive verification & handover state
  const [busyMatchId, setBusyMatchId] = useState<string | null>(null);

  const loadMatchData = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const token = await getIdToken();
        if (!token) return;
        const [mRes, cRes, rRes, jRes, eRes] = await Promise.all([
          fetchMatches(token),
          fetchClaims(token),
          fetchRecoveries(token),
          fetchAgentJobs(token),
          fetchAgentEvents(token),
        ]);
        setMatches(mRes.matches);
        setClaims(cRes.claims);
        setRecoveries(rRes.recoveries);
        setAgentJobs(jRes.agentJobs);
        setAgentEvents(eRes.agentEvents);
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load match updates right now.',
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [user, getIdToken],
  );

  useEffect(() => {
    if (!authReady || !user) {
      setMatches([]);
      setClaims([]);
      setRecoveries([]);
      setAgentJobs([]);
      setAgentEvents([]);
      return;
    }
    void loadMatchData(false);
  }, [authReady, user, loadMatchData]);

  // Auto-refresh briefly while any investigation job is actively running
  useEffect(() => {
    const hasActiveJob = agentJobs.some(
      (j) =>
        j.status === 'pending' ||
        j.status === 'analyzing' ||
        j.status === 'searching',
    );
    if (!hasActiveJob || !user) return;
    const timer = window.setInterval(() => {
      void loadMatchData(true);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [agentJobs, user, loadMatchData]);

  const handleStartVerification = async (matchId: string) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await startClaimVerification(token, matchId);
      setSelectedMatchId(matchId);
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to start ownership verification.',
      );
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleSubmitVerificationStep = async (
    matchId: string,
    claim: VerificationChallenge,
    answers: VerificationAnswerSubmission[],
    photos: StagedPhoto[],
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');

      const mediaIds: string[] = [];
      for (const photo of photos) {
        if (photo.uploadedMediaId) {
          mediaIds.push(photo.uploadedMediaId);
        } else {
          const uploaded = await uploadPrivateMedia(token, photo.payload);
          mediaIds.push(uploaded.mediaId);
        }
      }

      const res = await submitClaimVerification(token, claim.id, answers, mediaIds);
      if (res.claim.status === 'in_progress') {
        setActionBanner('Answer saved. Continue to the next verification question.');
      } else if (res.claim.status === 'passed') {
        setActionBanner(
          'Your answers were submitted. The finder or campus staff will review and share pickup details next.',
        );
      } else if (res.claim.status === 'awaiting_review' || res.claim.status === 'escalated') {
        setActionBanner('Your claim is under review.');
      } else if (res.claim.status === 'locked') {
        setActionBanner('Additional verification is required.');
      } else if (res.claim.status === 'failed') {
        setActionBanner("We couldn't confirm ownership yet.");
      }
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to submit verification details.',
      );
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleEscalateClaim = async (
    matchId: string,
    claim: VerificationChallenge,
    reason: string,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await escalateClaimReview(token, claim.id, reason || undefined);
      setActionBanner('Your claim has been escalated for campus staff review.');
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to escalate claim.');
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleApproveHandover = async (
    matchId: string,
    claim: VerificationChallenge,
    meetingLocation: string,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await approveClaimHandover(token, claim.id, {
        ...(meetingLocation ? { meetingLocation } : {}),
      });
      setActionBanner(
        'Collection approved. A private 6-digit recovery code has been sent to the owner.',
      );
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to approve collection.');
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleRequestAdditionalEvidence = async (
    matchId: string,
    claim: VerificationChallenge,
    note: string,
    followUpQuestion: string,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await requestAdditionalClaimEvidence(token, claim.id, {
        ...(note ? { note } : {}),
        ...(followUpQuestion ? { followUpQuestion } : {}),
      });
      setActionBanner('Requested additional ownership details from the claimant.');
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to request additional evidence.',
      );
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleRejectHandover = async (
    matchId: string,
    claim: VerificationChallenge,
    reason?: string,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await rejectClaimHandover(token, claim.id, reason || undefined);
      setActionBanner('Claim rejected and match closed.');
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reject claim.');
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleVerifyRecoveryCode = async (
    matchId: string,
    recovery: HandoverRecord,
    code: string,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await verifyRecoveryHandoverCode(token, recovery.id, code);
      setActionBanner(
        'Recovery code verified. Waiting for the owner to confirm they received the item.',
      );
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify recovery code.');
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleConfirmRecovery = async (
    matchId: string,
    recovery: HandoverRecord,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await confirmRecoveryHandover(token, recovery.id);
      setActionBanner(
        res.recovery.status === 'completed'
          ? 'Item recovered! Your item is back where it belongs.'
          : 'Handover confirmation recorded.',
      );
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to confirm handover right now.',
      );
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleRegenerateRecoveryCode = async (
    matchId: string,
    recovery: HandoverRecord,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await regenerateRecoveryHandoverCode(token, recovery.id);
      setActionBanner('Generated a fresh 6-digit recovery code.');
      await loadMatchData(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to regenerate recovery code.',
      );
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleRevokeHandover = async (
    matchId: string,
    recovery: HandoverRecord,
    reason: string,
  ) => {
    setError(null);
    setActionBanner(null);
    setBusyMatchId(matchId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      await revokeRecoveryHandover(token, recovery.id, reason || undefined);
      setActionBanner('Handover authorization cancelled.');
      await loadMatchData(true);
      onWorkspaceChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to cancel handover authorization.',
      );
    } finally {
      setBusyMatchId(null);
    }
  };

  const reportById = new Map(reports.map((r) => [r.id, r]));

  if (authReady && !user) {
    return (
      <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 sm:p-8 space-y-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#102421]">
            Matches
          </h1>
          <p className="text-sm text-[#4A615D]">
            Sign in with Google to review potential matches and verify ownership.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          disabled={signingIn}
          className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>{signingIn ? 'Signing in…' : 'Sign in with Google'}</span>
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#102421]">
            Matches
          </h1>
          <p className="text-sm text-[#4A615D]">
            Review potential matches, verify ownership safely, and coordinate pickup.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadMatchData(false)}
          disabled={loading}
          className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-xs font-medium text-[#102421] hover:bg-[#F7F9F8] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-[#087F73] ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      ) : null}

      {actionBanner ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-2xl border border-[#CBE6E1] bg-[#E9F5F3] p-4 text-sm font-medium text-[#087F73]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionBanner}</span>
        </div>
      ) : null}

      {loading && matches.length === 0 ? (
        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 text-sm text-[#4A615D]">
          Checking for matches…
        </section>
      ) : matches.length === 0 ? (
        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E9F5F3] text-[#087F73]">
            <Sparkles className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#102421]">
              No matches found yet
            </h2>
            <p className="mx-auto max-w-md text-sm text-[#4A615D]">
              {reports.length === 0
                ? 'Report a lost or found item first and we will look for matching reports automatically.'
                : 'Your active reports are saved. Possible matches appear here automatically as new reports arrive.'}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3 pt-1">
            {reports.length === 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('report-lost')}
                  className="min-h-[44px] whitespace-nowrap rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C]"
                >
                  I lost something
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('report-found')}
                  className="min-h-[44px] whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-5 py-2.5 text-sm font-semibold text-[#102421] hover:bg-[#F7F9F8]"
                >
                  I found something
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="min-h-[44px] whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-5 py-2.5 text-sm font-semibold text-[#102421] hover:bg-[#F7F9F8]"
              >
                View My Reports
              </button>
            )}
          </div>
        </section>
      ) : (
        <ul className="space-y-4">
          {matches.map((match) => {
            const ownReport =
              reportById.get(match.lostReportId) ??
              reportById.get(match.foundReportId);
            const isLostOwner = Boolean(
              user && (match.ownerUid === user.uid || ownReport?.id === match.lostReportId),
            );
            const isFinder = Boolean(
              user && (match.finderUid === user.uid || ownReport?.id === match.foundReportId),
            );
            const canApprove = Boolean(isFinder || isAdmin);

            const relatedClaim = claims.find((c) => c.matchCandidateId === match.id);
            const relatedRecovery = recoveries.find(
              (r) => r.matchCandidateId === match.id,
            );
            const relatedEvents = agentEvents.filter(
              (e) => e.investigationId === match.investigationId,
            );
            const relatedJob = agentJobs.find(
              (j) => j.id === match.investigationId,
            );
            const isReviewOpen = selectedMatchId === match.id;
            const isBusy = busyMatchId === match.id;

            const displayTitle =
              ownReport?.title ??
              match.foundSummary?.title ??
              match.lostSummary?.title ??
              'Matched item';
            const displayVenue =
              match.foundSummary?.venueLabel ??
              match.lostSummary?.venueLabel ??
              ownReport?.location.venueLabel ??
              'Campus';
            const displayDate =
              match.foundSummary?.occurredAt ??
              match.lostSummary?.occurredAt ??
              match.updatedAt;
            const displayCategory =
              ownReport?.categoryHint ??
              match.foundSummary?.categoryHint ??
              match.lostSummary?.categoryHint ??
              'other';
            const strengthLabel = formatMatchStrength(
              match.scores.overall,
              match.confidenceLevel,
            );
            const competingClaimCount = claims.filter(
              (c) =>
                c.foundReportId === match.foundReportId &&
                c.id !== relatedClaim?.id &&
                !['rejected', 'cancelled', 'expired'].includes(c.status),
            ).length;
            const defaultCollectionLocation =
              match.foundSummary?.storageLocation ??
              match.foundSummary?.venueLabel ??
              'Campus Security Desk';

            return (
              <li
                key={match.id}
                className="rounded-2xl border border-[#DCE4E1] bg-white p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <PrivatePhotoThumb
                      mediaId={ownReport?.privateMediaIds[0]}
                      category={displayCategory}
                      alt={displayTitle}
                      className="h-16 w-16"
                    />

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-[#102421]">
                          {displayTitle}
                        </h2>
                        <span
                          className={`text-xs font-semibold ${
                            strengthLabel === 'Strong match'
                              ? 'text-[#087F73]'
                              : strengthLabel === 'Possible match'
                                ? 'text-[#102421]'
                                : 'text-[#D97706]'
                          }`}
                        >
                          · {strengthLabel}
                        </span>
                      </div>

                      <p className="text-xs text-[#4A615D]">
                        {displayVenue} · {formatFriendlyDate(displayDate)} ·{' '}
                        <span className="font-medium text-[#102421]">
                          {formatMatchStatusForUser(match.status)}
                        </span>
                      </p>

                      {match.supportingSignals.length > 0 ? (
                        <ul className="space-y-0.5 text-xs text-[#4A615D]">
                          {match.supportingSignals.slice(0, 3).map((reason, idx) => (
                            <li key={idx}>• {reason}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[#4A615D]">
                          {match.explainableSummary}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMatchId(isReviewOpen ? null : match.id)
                    }
                    aria-expanded={isReviewOpen}
                    className="min-h-[44px] shrink-0 whitespace-nowrap rounded-xl bg-[#087F73] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#06665C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                  >
                    {isReviewOpen ? 'Close review' : 'Review match'}
                  </button>
                </div>

                {isReviewOpen ? (
                  <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-4 sm:p-5 space-y-4 text-sm">
                    {/* Clear match summary + contradictions */}
                    <div className="space-y-2">
                      <p className="text-sm text-[#102421]">
                        {match.explainableSummary}
                      </p>

                      {match.contradictions.length > 0 ? (
                        <div className="rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-3 text-xs text-[#102421] space-y-1">
                          <p className="inline-flex items-center gap-1.5 font-semibold text-[#D97706]">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Differences to double-check</span>
                          </p>
                          <ul className="list-disc pl-4 space-y-0.5 text-[#4A615D]">
                            {match.contradictions.map((c) => (
                              <li key={c.id}>{c.summary}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      {match.missingEvidenceNotes.length > 0 ? (
                        <p className="text-xs text-[#4A615D]">
                          {match.missingEvidenceNotes[0]}
                        </p>
                      ) : null}
                    </div>

                    {/* Handover / Ready for Collection / Item Recovered */}
                    {relatedRecovery && relatedRecovery.status !== 'cancelled' ? (
                      <HandoverStatusCards
                        itemTitle={displayTitle}
                        category={displayCategory}
                        mediaId={ownReport?.privateMediaIds[0]}
                        fallbackLocation={defaultCollectionLocation}
                        recovery={relatedRecovery}
                        isOwner={isLostOwner}
                        isFinderOrAdmin={canApprove}
                        isBusy={isBusy}
                        onVerifyCode={(rec, code) =>
                          handleVerifyRecoveryCode(match.id, rec, code)
                        }
                        onConfirmHandover={(rec) =>
                          handleConfirmRecovery(match.id, rec)
                        }
                        onRegenerateCode={(rec) =>
                          handleRegenerateRecoveryCode(match.id, rec)
                        }
                        onRevokeHandover={(rec, reason) =>
                          handleRevokeHandover(match.id, rec, reason)
                        }
                      />
                    ) : match.status === 'reunited' ? (
                      <div className="flex items-start gap-2.5 rounded-xl border border-[#CBE6E1] bg-white p-4">
                        <CheckCircle2
                          className="mt-0.5 h-5 w-5 shrink-0 text-[#087F73]"
                          aria-hidden="true"
                        />
                        <div className="space-y-0.5">
                          <p className="font-semibold text-[#102421]">
                            Item recovered!
                          </p>
                          <p className="text-xs text-[#4A615D]">
                            Your item is back where it belongs.
                          </p>
                        </div>
                      </div>
                    ) : match.status === 'rejected' ? (
                      <p className="text-xs text-[#4A615D]">
                        This match was declined during review.
                      </p>
                    ) : (
                      /* Active Step-by-Step Verification & Authorized Claim Review */
                      <div className="space-y-4">
                        {isLostOwner ? (
                          <StepByStepVerificationCard
                            itemTitle={displayTitle}
                            claim={relatedClaim}
                            isBusy={isBusy}
                            onStartVerification={() =>
                              handleStartVerification(match.id)
                            }
                            onSubmitStep={(claim, answers, photos) =>
                              handleSubmitVerificationStep(
                                match.id,
                                claim,
                                answers,
                                photos,
                              )
                            }
                            onEscalateClaim={(claim, reason) =>
                              handleEscalateClaim(match.id, claim, reason)
                            }
                          />
                        ) : null}

                        {canApprove ? (
                          relatedClaim ? (
                            <ClaimReviewPanel
                              matchId={match.id}
                              itemTitle={displayTitle}
                              defaultLocation={defaultCollectionLocation}
                              claim={relatedClaim}
                              competingClaimCount={competingClaimCount}
                              isAdmin={isAdmin}
                              isBusy={isBusy}
                              onApprove={(claim, location) =>
                                handleApproveHandover(match.id, claim, location)
                              }
                              onRequestAdditionalEvidence={(
                                claim,
                                note,
                                followUpQuestion,
                              ) =>
                                handleRequestAdditionalEvidence(
                                  match.id,
                                  claim,
                                  note,
                                  followUpQuestion,
                                )
                              }
                              onReject={(claim, reason) =>
                                handleRejectHandover(match.id, claim, reason)
                              }
                              onEscalate={(claim, reason) =>
                                handleEscalateClaim(match.id, claim, reason)
                              }
                            />
                          ) : (
                            <p className="text-xs text-[#4A615D]">
                              Waiting for the possible owner to start ownership verification before collection can be reviewed.
                            </p>
                          )
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : null}

                {/* Progressive Disclosure for Investigation Details */}
                <details className="group border-t border-[#EDF2F0] pt-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-[#4A615D] hover:text-[#102421]">
                    <span>Investigation details</span>
                    <ChevronDown
                      className="h-4 w-4 transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>

                  <div className="mt-3 space-y-3 text-xs text-[#4A615D]">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                      <div>
                        <p>Visual</p>
                        <p className="font-mono font-semibold text-[#102421]">
                          {match.scores.visual}%
                        </p>
                      </div>
                      <div>
                        <p>Description</p>
                        <p className="font-mono font-semibold text-[#102421]">
                          {match.scores.semantic}%
                        </p>
                      </div>
                      <div>
                        <p>Location</p>
                        <p className="font-mono font-semibold text-[#102421]">
                          {match.scores.spatial}%
                        </p>
                      </div>
                      <div>
                        <p>Timing</p>
                        <p className="font-mono font-semibold text-[#102421]">
                          {match.scores.temporal}%
                        </p>
                      </div>
                      <div>
                        <p>Details</p>
                        <p className="font-mono font-semibold text-[#102421]">
                          {match.scores.distinctive}%
                        </p>
                      </div>
                      <div>
                        <p>Evidence</p>
                        <p className="font-mono font-semibold text-[#102421]">
                          {match.scores.coverageScore}%
                        </p>
                      </div>
                    </div>

                    {match.contradictions.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-[#D97706]">
                          Differences noted
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {match.contradictions.map((flag) => (
                            <li key={flag.id}>{flag.summary}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {relatedJob || relatedEvents.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-[#102421]">Activity log</p>
                        {relatedEvents.length > 0 ? (
                          <ul className="space-y-0.5">
                            {relatedEvents.map((ev) => (
                              <li key={ev.id}>
                                {ev.summary} ({formatFriendlyDate(ev.createdAt)})
                              </li>
                            ))}
                          </ul>
                        ) : relatedJob ? (
                          <p>
                            Evaluated {relatedJob.candidatesEvaluated} candidate(s) ·{' '}
                            {formatFriendlyDate(relatedJob.startedAt)}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
