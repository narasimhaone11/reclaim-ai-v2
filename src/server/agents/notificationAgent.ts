import type { MatchConfidenceLevel } from '../../shared/constants/domain.ts';
import type {
  HandoverRecord,
  MatchCandidate,
  MatchingProfileRecord,
  Report,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';

/**
 * Purely deterministic Notification Agent (zero LLM calls).
 * Deduplicates notifications by dedupKey/relatedEntityId and never leaks secrets or recovery codes.
 */
export class NotificationAgent {
  private readonly persistence: FirestorePersistenceService;

  constructor(persistence: FirestorePersistenceService) {
    this.persistence = persistence;
  }

  public async notifyMatchFound(
    params: {
      lostProfile: MatchingProfileRecord;
      foundProfile: MatchingProfileRecord;
      match: MatchCandidate;
      confidenceLevel: MatchConfidenceLevel | 'no_match';
    },
    idToken: string,
  ): Promise<void> {
    const matchLabel =
      params.confidenceLevel === 'strong_match'
        ? 'Strong match'
        : params.confidenceLevel === 'possible_match'
          ? 'Possible match'
          : 'Weak match';

    await Promise.all([
      this.persistence
        .createNotificationIfNew(
          {
            recipientUid: params.lostProfile.reporterUid,
            kind: 'match_found',
            title: `${matchLabel} found for your lost item`,
            message: `${params.foundProfile.itemName} reported near ${params.foundProfile.venueLabel}. Open Matches to review details and verify ownership.`,
            relatedEntityId: params.match.id,
            navigationTarget: 'matches',
            dedupKey: `match_found:${params.match.id}:${params.lostProfile.reporterUid}`,
          },
          idToken,
        )
        .catch(() => null),
      this.persistence
        .createNotificationIfNew(
          {
            recipientUid: params.foundProfile.reporterUid,
            kind: 'match_found',
            title: `${matchLabel} for the item you found`,
            message: `Someone reported losing a matching ${params.lostProfile.itemName} near ${params.lostProfile.venueLabel}.`,
            relatedEntityId: params.match.id,
            navigationTarget: 'matches',
            dedupKey: `match_found:${params.match.id}:${params.foundProfile.reporterUid}`,
          },
          idToken,
        )
        .catch(() => null),
    ]);
  }

  public async notifyAdditionalEvidenceRequired(
    params: {
      report: Report;
      round: number;
      reasonSummary: string;
    },
    idToken: string,
  ): Promise<void> {
    await this.persistence
      .createNotificationIfNew(
        {
          recipientUid: params.report.reporterUid,
          kind: 'additional_evidence_required',
          title: 'More details can improve your match',
          message: `${params.reasonSummary} Open My Reports to answer a quick question or attach a photo.`,
          relatedEntityId: params.report.id,
          navigationTarget: 'reports',
          dedupKey: `clarify:${params.report.id}:r${params.round}`,
        },
        idToken,
      )
      .catch(() => null);
  }

  public async notifyVerificationSubmitted(
    params: {
      claim: VerificationChallenge;
      nextStatus: 'passed' | 'in_progress';
    },
    idToken: string,
  ): Promise<void> {
    if (!params.claim.responderUid) return;
    await this.persistence
      .createNotificationIfNew(
        {
          recipientUid: params.claim.responderUid,
          kind: 'verification_submitted',
          title: 'Claim ready for your review',
          message:
            params.nextStatus === 'passed'
              ? 'A claimant submitted ownership details for your found item. Open Matches to review and decide on handover.'
              : 'A claimant submitted verification details that need your or campus staff review before handover.',
          relatedEntityId: params.claim.id,
          navigationTarget: 'matches',
          dedupKey: `ver_sub:${params.claim.id}:a${params.claim.attemptCount}`,
        },
        idToken,
      )
      .catch(() => null);
  }

  public async notifyAdditionalVerificationRequested(
    params: {
      claim: VerificationChallenge;
      note?: string;
    },
    idToken: string,
  ): Promise<void> {
    await this.persistence
      .createNotificationIfNew(
        {
          recipientUid: params.claim.claimantUid,
          kind: 'verification_required',
          title: 'Additional verification is required',
          message: params.note
            ? `Reviewer request: ${params.note} Open Matches to share one more detail or supporting photo.`
            : 'The reviewer requested one more detail to confirm ownership. Open Matches to continue.',
          relatedEntityId: params.claim.id,
          navigationTarget: 'matches',
          dedupKey: `ver_more:${params.claim.id}:${Date.now()}`,
        },
        idToken,
      )
      .catch(() => null);
  }

  public async notifyVerificationLocked(
    claim: VerificationChallenge,
    idToken: string,
  ): Promise<void> {
    await this.persistence
      .createNotificationIfNew(
        {
          recipientUid: claim.claimantUid,
          kind: 'verification_result',
          title: 'Additional verification required',
          message:
            'Your claim has been queued for campus staff review. Reach out to support if you have extra proof.',
          relatedEntityId: claim.id,
          navigationTarget: 'matches',
          dedupKey: `ver_locked:${claim.id}`,
        },
        idToken,
      )
      .catch(() => null);
  }

  public async notifyClaimEscalated(
    params: {
      claim: VerificationChallenge;
      reason: string;
    },
    idToken: string,
  ): Promise<void> {
    await Promise.all([
      this.persistence
        .createNotificationIfNew(
          {
            recipientUid: params.claim.claimantUid,
            kind: 'claim_escalated',
            title: 'Your claim is under review',
            message:
              'A campus staff member is reviewing this claim to verify ownership fairly.',
            relatedEntityId: params.claim.id,
            navigationTarget: 'matches',
            dedupKey: `claim_esc:${params.claim.id}:${params.claim.claimantUid}`,
          },
          idToken,
        )
        .catch(() => null),
      params.claim.responderUid
        ? this.persistence
            .createNotificationIfNew(
              {
                recipientUid: params.claim.responderUid,
                kind: 'claim_escalated',
                title: 'Claim escalated for staff review',
                message: `Staff review requested for claim review (${params.reason.slice(0, 120)}).`,
                relatedEntityId: params.claim.id,
                navigationTarget: 'matches',
                dedupKey: `claim_esc:${params.claim.id}:${params.claim.responderUid}`,
              },
              idToken,
            )
            .catch(() => null)
        : Promise.resolve(null),
    ]);
  }

  public async notifyHandoverAuthorized(
    params: {
      recovery: HandoverRecord;
      claim: VerificationChallenge;
      finderUid: string;
      meetingLocation: string;
    },
    idToken: string,
  ): Promise<void> {
    // SECURITY: Never place the 6-digit recovery code into notification messages or finder payloads!
    await Promise.all([
      this.persistence
        .createNotificationIfNew(
          {
            recipientUid: params.claim.claimantUid,
            kind: 'handover_authorized',
            title: 'Ready for collection',
            message: `Your claim was approved for collection at ${params.meetingLocation}. Open Matches to view your 6-digit recovery code.`,
            relatedEntityId: params.recovery.id,
            navigationTarget: 'matches',
            dedupKey: `handover_auth:${params.recovery.id}:${params.claim.claimantUid}`,
          },
          idToken,
        )
        .catch(() => null),
      params.finderUid
        ? this.persistence
            .createNotificationIfNew(
              {
                recipientUid: params.finderUid,
                kind: 'handover_authorized',
                title: 'Handover approved',
                message: `Handover approved for ${params.meetingLocation}. Ask the owner for their 6-digit recovery code when meeting in person.`,
                relatedEntityId: params.recovery.id,
                navigationTarget: 'matches',
                dedupKey: `handover_auth:${params.recovery.id}:${params.finderUid}`,
              },
              idToken,
            )
            .catch(() => null)
        : Promise.resolve(null),
    ]);
  }

  public async notifyCodeVerifiedPendingOwner(
    recovery: HandoverRecord,
    idToken: string,
  ): Promise<void> {
    await this.persistence
      .createNotificationIfNew(
        {
          recipientUid: recovery.ownerUid,
          kind: 'handover_authorized',
          title: 'Recovery code verified — confirm receipt',
          message:
            'Your 6-digit recovery code was verified in person. Tap Confirm handover once the item is in your hands.',
          relatedEntityId: recovery.id,
          navigationTarget: 'matches',
          dedupKey: `handover_code_ok:${recovery.id}`,
        },
        idToken,
      )
      .catch(() => null);
  }

  public async notifyHandoverRevoked(
    recovery: HandoverRecord,
    idToken: string,
  ): Promise<void> {
    await this.persistence
      .createNotificationIfNew(
        {
          recipientUid: recovery.ownerUid,
          kind: 'verification_result',
          title: 'Handover authorization paused',
          message:
            'The handover authorization for this item was cancelled during review.',
          relatedEntityId: recovery.id,
          navigationTarget: 'matches',
          dedupKey: `handover_rev:${recovery.id}:${Date.now()}`,
        },
        idToken,
      )
      .catch(() => null);
  }

  public async notifyClaimRejected(
    claim: VerificationChallenge,
    idToken: string,
  ): Promise<void> {
    await this.persistence
      .createNotificationIfNew(
        {
          recipientUid: claim.claimantUid,
          kind: 'verification_result',
          title: 'Claim update',
          message:
            "We couldn't confirm ownership for this match based on the details reviewed.",
          relatedEntityId: claim.id,
          navigationTarget: 'matches',
          dedupKey: `claim_rej:${claim.id}`,
        },
        idToken,
      )
      .catch(() => null);
  }

  public async notifyHandoverCompleted(
    recovery: HandoverRecord,
    idToken: string,
  ): Promise<void> {
    await Promise.all([
      this.persistence
        .createNotificationIfNew(
          {
            recipientUid: recovery.ownerUid,
            kind: 'handover_completed',
            title: 'Item recovered!',
            message:
              'Your item is back where it belongs. Recovery and handover are complete.',
            relatedEntityId: recovery.id,
            navigationTarget: 'matches',
            dedupKey: `handover_done:${recovery.id}:${recovery.ownerUid}`,
          },
          idToken,
        )
        .catch(() => null),
      this.persistence
        .createNotificationIfNew(
          {
            recipientUid: recovery.finderUid,
            kind: 'handover_completed',
            title: 'Item reunited with owner',
            message:
              'Thank you for helping return this item safely. Case marked as recovered.',
            relatedEntityId: recovery.id,
            navigationTarget: 'matches',
            dedupKey: `handover_done:${recovery.id}:${recovery.finderUid}`,
          },
          idToken,
        )
        .catch(() => null),
    ]);
  }
}
