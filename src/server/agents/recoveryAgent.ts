import crypto from 'node:crypto';
import { VALIDATION_LIMITS } from '../../shared/constants/domain.ts';
import type {
  HandoverRecord,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import { isAuthorizedForRecord } from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import { defaultRateLimiter } from '../middleware/rateLimit.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import type { AuthenticatedActor } from '../services/contracts.ts';
import {
  generateRecoveryCode,
  hmacAuthorizationCode,
  sealRecoveryCode,
  verifyAuthorizationCodeHmac,
} from '../services/sealedVerification.ts';
import { NotificationAgent } from './notificationAgent.ts';

function sanitizeSafeMeetingLocation(
  rawLocation: string | undefined,
  fallbackLocation?: string,
): string {
  const candidate = (rawLocation || fallbackLocation || 'Campus Security Desk').trim();
  // Never store personal phone numbers or email addresses in public collection instructions
  const redacted = candidate
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[security desk]')
    .replace(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\b\d{3}-\d{4}\b/g, '[campus desk]')
    .trim();
  return (redacted || 'Campus Security Desk').slice(0, 180);
}

export class RecoveryAgent {
  private readonly persistence: FirestorePersistenceService;
  private readonly notificationAgent: NotificationAgent;

  constructor(
    persistence: FirestorePersistenceService,
    notificationAgent: NotificationAgent = new NotificationAgent(persistence),
  ) {
    this.persistence = persistence;
    this.notificationAgent = notificationAgent;
  }

  public async approveHandover(
    claimId: string,
    input: {
      meetingLocation?: string;
      scheduledFor?: string;
      notes?: string;
    },
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<{
    claim: VerificationChallenge | null;
    recovery: HandoverRecord;
  }> {
    const startMs = Date.now();
    const claim = await this.persistence.getClaimById(claimId, idToken);
    if (!claim) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Claim not found.');
    }

    const finderUid = claim.responderUid ?? '';
    if (actor.role !== 'admin' && actor.uid !== finderUid) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the finder or an administrator can approve item handover.',
      );
    }

    if (
      (claim.status === 'locked' ||
        claim.status === 'escalated' ||
        claim.requiresAdminApproval) &&
      actor.role !== 'admin'
    ) {
      throw new AppHttpError(
        403,
        'ADMIN_REVIEW_REQUIRED',
        'This claim requires campus staff review before handover can be authorized.',
      );
    }

    if (actor.role !== 'admin' && claim.attemptCount === 0) {
      throw new AppHttpError(409, 'EVIDENCE_REQUIRED', 'Wait for the claimant to submit ownership evidence.');
    }

    if (
      claim.status === 'rejected' ||
      claim.status === 'cancelled' ||
      claim.status === 'expired'
    ) {
      throw new AppHttpError(
        409,
        'CLAIM_CLOSED',
        'Closed or rejected claims cannot be approved.',
      );
    }

    const recovered = await this.persistence
      .isReportRecovered(claim.foundReportId, idToken)
      .catch(() => false);
    if (recovered) {
      throw new AppHttpError(
        409,
        'ITEM_ALREADY_RECOVERED',
        'This item has already been recovered.',
      );
    }

    const match = await this.persistence.getMatchById(
      claim.matchCandidateId,
      idToken,
    );
    if (!match) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Associated match not found.');
    }
    if (match.status === 'reunited') {
      throw new AppHttpError(
        409,
        'ITEM_ALREADY_RECOVERED',
        'This match has already been marked recovered.',
      );
    }

    const existingRec = await this.persistence
      .findRecoveryByMatchId(match.id, idToken, actor)
      .catch(() => null);
    const recoveryId =
      existingRec?.id ??
      `rec_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

    const recoveryCode = generateRecoveryCode();
    const authorizationCodeHash = hmacAuthorizationCode(
      recoveryCode,
      recoveryId,
      claim.id,
    );
    const sealedRecoveryCode = sealRecoveryCode(
      recoveryCode,
      recoveryId,
      match.ownerUid ?? claim.claimantUid,
    );
    const nowMs = Date.now();
    const codeIssuedAt = new Date(nowMs).toISOString();
    const authorizationExpiresAt = new Date(
      nowMs + VALIDATION_LIMITS.RECOVERY_CODE_TTL_MS,
    ).toISOString();

    const meetingLocation = sanitizeSafeMeetingLocation(
      input.meetingLocation,
      match.foundSummary?.storageLocation ?? match.foundSummary?.venueLabel,
    );

    const nextClaimStatus: 'approved' | 'admin_override' =
      actor.role === 'admin' &&
      (claim.status === 'locked' ||
        claim.status === 'escalated' ||
        claim.status === 'failed' ||
        Boolean(claim.requiresAdminApproval))
        ? 'admin_override'
        : 'approved';

    const recovery = await this.persistence.approveClaimAndLockFoundItemAtomic(
      {
        foundReportId: claim.foundReportId,
        match,
        claim,
        recoveryId,
        authorizedByUid: actor.uid,
        authorizationCodeHash,
        sealedRecoveryCode,
        authorizationExpiresAt,
        codeIssuedAt,
        nextClaimStatus,
        meetingLocation,
        ...(input.scheduledFor ? { scheduledFor: input.scheduledFor } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
        actor,
      },
      idToken,
    );

    await this.notificationAgent.notifyHandoverAuthorized(
      {
        recovery,
        claim,
        finderUid,
        meetingLocation,
      },
      idToken,
    );

    const updatedClaim = await this.persistence.getClaimById(claim.id, idToken);

    await this.persistence
      .createAgentEvent(
        {
          jobId: match.investigationId,
          reportId:
            actor.uid === claim.claimantUid
              ? claim.lostReportId
              : claim.foundReportId,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: 'authorize_handover',
          summary: `Locked found item and authorized handover at ${meetingLocation}; issued owner-only 6-digit recovery code.`,
          outcome: 'authorized',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return {
      claim: updatedClaim,
      recovery,
    };
  }

  public async requestAdditionalEvidence(
    claimId: string,
    input: { note?: string; followUpQuestion?: string },
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<VerificationChallenge> {
    const startMs = Date.now();
    const claim = await this.persistence.getClaimById(claimId, idToken);
    if (!claim) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Claim not found.');
    }

    if (actor.role !== 'admin' && actor.uid !== claim.responderUid) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the finder or an administrator can request additional verification details.',
      );
    }

    if (
      ['approved', 'rejected', 'admin_override', 'cancelled', 'expired'].includes(
        claim.status,
      )
    ) {
      throw new AppHttpError(
        409,
        'CLAIM_CLOSED',
        'Cannot request more details on a finalized or closed claim.',
      );
    }

    let updatedQuestions = [...claim.questions];
    let nextStepIndex = claim.currentStepIndex;
    if (input.followUpQuestion?.trim() && updatedQuestions.length < 5) {
      updatedQuestions = [
        ...updatedQuestions,
        {
          questionId: `q_${updatedQuestions.length + 1}`,
          prompt: input.followUpQuestion.trim().slice(0, 220),
          targetAspect: 'reviewer follow-up detail',
        },
      ];
      nextStepIndex = updatedQuestions.length - 1;
    } else if (updatedQuestions.length > 0) {
      nextStepIndex = 0;
    }

    const updatedClaim = await this.persistence.updateClaim(
      {
        ...claim,
        status: 'additional_evidence_required',
        questions: updatedQuestions,
        currentStepIndex: nextStepIndex,
        ...(input.note ? { reviewerNotes: input.note.trim().slice(0, 500) } : {}),
      },
      idToken,
    );

    await this.notificationAgent.notifyAdditionalVerificationRequested(
      {
        claim: updatedClaim,
        note: input.note,
      },
      idToken,
    );

    await this.persistence
      .createAgentEvent(
        {
          jobId: `clm_job_${claim.id}`,
          reportId:
            actor.uid === claim.claimantUid
              ? claim.lostReportId
              : claim.foundReportId,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: 'request_additional_evidence',
          summary: `Requested additional ownership details for claim ${claim.id}.`,
          outcome: 'additional_evidence_required',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return updatedClaim;
  }

  public async rejectClaim(
    claimId: string,
    actor: AuthenticatedActor,
    idToken: string,
    reason?: string,
  ): Promise<VerificationChallenge> {
    const startMs = Date.now();
    const claim = await this.persistence.getClaimById(claimId, idToken);
    if (!claim) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Claim not found.');
    }

    if (actor.role !== 'admin' && actor.uid !== claim.responderUid) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the finder or an administrator can reject a claim.',
      );
    }

    if (claim.status === 'approved' || claim.status === 'admin_override') {
      throw new AppHttpError(
        409,
        'CLAIM_ALREADY_APPROVED',
        'Revoke handover authorization before rejecting an approved claim.',
      );
    }

    const updatedClaim = await this.persistence.updateClaim(
      {
        ...claim,
        status: 'rejected',
        reviewerNotes:
          reason?.trim().slice(0, 500) ||
          'Claim was declined during finder/staff review.',
        evaluationRationale:
          claim.evaluationRationale ||
          'Claim was declined during finder/staff review.',
        requiresAdminApproval: false,
      },
      idToken,
    );

    await this.persistence
      .updateMatchStatus(claim.matchCandidateId, 'rejected', idToken)
      .catch(() => undefined);

    await this.notificationAgent.notifyClaimRejected(claim, idToken);

    await this.persistence
      .createAgentEvent(
        {
          jobId: `clm_job_${claim.id}`,
          reportId:
            actor.uid === claim.claimantUid
              ? claim.lostReportId
              : claim.foundReportId,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: 'reject_claim',
          summary: `Declined claim ${claim.id} and marked match rejected.`,
          outcome: 'rejected',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return updatedClaim;
  }

  public async escalateClaim(
    claimId: string,
    actor: AuthenticatedActor,
    idToken: string,
    reason?: string,
  ): Promise<VerificationChallenge> {
    const startMs = Date.now();
    const claim = await this.persistence.getClaimById(claimId, idToken);
    if (!claim) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Claim not found.');
    }

    if (
      !isAuthorizedForRecord(actor, [
        claim.claimantUid,
        claim.responderUid ?? '',
      ])
    ) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only involved parties or an administrator can escalate a claim.',
      );
    }

    const escalatedReason =
      reason?.trim().slice(0, 400) ||
      'Flagged for administrator ownership review.';

    const updatedClaim = await this.persistence.updateClaim(
      {
        ...claim,
        status: 'escalated',
        requiresAdminApproval: true,
        escalatedReason,
      },
      idToken,
    );

    await this.notificationAgent.notifyClaimEscalated(
      { claim: updatedClaim, reason: escalatedReason },
      idToken,
    );

    await this.persistence
      .createAgentEvent(
        {
          jobId: `clm_job_${claim.id}`,
          reportId:
            actor.uid === claim.claimantUid
              ? claim.lostReportId
              : claim.foundReportId,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: 'escalate_claim',
          summary: `Escalated claim ${claim.id} for administrator review.`,
          outcome: 'escalated',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return updatedClaim;
  }

  public async verifyHandoverCode(
    recoveryId: string,
    input: { recoveryCode: string; notes?: string },
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<HandoverRecord> {
    const startMs = Date.now();
    const raw = await this.persistence.getStoredRecoveryRaw(recoveryId, idToken);
    if (!raw) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Recovery record not found.');
    }

    if (actor.role !== 'admin' && actor.uid !== raw.finderUid) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the finder or campus staff releasing the item can verify the recovery code.',
      );
    }

    if (raw.status === 'pending_authorization') {
      throw new AppHttpError(
        409,
        'AWAITING_APPROVAL',
        'Handover must be approved before verifying a recovery code.',
      );
    }

    if (raw.status === 'cancelled' || raw.revokedAt) {
      throw new AppHttpError(
        409,
        'HANDOVER_CANCELLED',
        'This handover authorization has been cancelled.',
      );
    }

    if (raw.status === 'completed' || raw.codeUsedAt || raw.codeVerifiedAt) {
      throw new AppHttpError(
        409,
        'CODE_ALREADY_USED',
        'This recovery code has already been used.',
      );
    }

    if (raw.codeLockedUntil && Date.parse(raw.codeLockedUntil) > Date.now()) {
      throw new AppHttpError(
        423,
        'CODE_LOCKED',
        'Code verification is temporarily locked after repeated incorrect tries. Ask the owner to regenerate a fresh code or wait 15 minutes.',
      );
    }

    defaultRateLimiter.checkAndConsume(
      `code_verify:${recoveryId}:${actor.uid}`,
      10,
      60_000,
      'Too many code verification attempts. Please wait briefly before trying again.',
    );

    if (
      raw.status === 'expired' ||
      (raw.authorizationExpiresAt &&
        Date.parse(raw.authorizationExpiresAt) <= Date.now())
    ) {
      if (raw.status !== 'expired') {
        await this.persistence
          .updateRecoveryRecord({ id: raw.id, status: 'expired' }, idToken, actor, raw)
          .catch(() => undefined);
      }
      throw new AppHttpError(
        410,
        'CODE_EXPIRED',
        'This 6-digit recovery code has expired. The owner can generate a fresh code from their Ready for collection screen.',
      );
    }

    const isValidCode = verifyAuthorizationCodeHmac(
      input.recoveryCode,
      raw.authorizationCodeHash ?? '',
      raw.id,
      raw.claimId,
    );

    if (!isValidCode) {
      const nextAttempts = (raw.codeAttempts ?? 0) + 1;
      const lockedUntil =
        nextAttempts >= VALIDATION_LIMITS.MAX_RECOVERY_CODE_ATTEMPTS
          ? new Date(
              Date.now() + VALIDATION_LIMITS.RECOVERY_CODE_LOCK_MS,
            ).toISOString()
          : undefined;

      await this.persistence
        .updateRecoveryRecord(
          {
            id: raw.id,
            status: raw.status,
            codeAttempts: nextAttempts,
            ...(lockedUntil ? { codeLockedUntil: lockedUntil } : {}),
          },
          idToken,
          actor,
          raw,
        )
        .catch(() => undefined);

      if (lockedUntil) {
        throw new AppHttpError(
          423,
          'CODE_LOCKED',
          'Too many incorrect recovery code attempts. Verification is locked for 15 minutes.',
        );
      }
      throw new AppHttpError(
        400,
        'INVALID_RECOVERY_CODE',
        'That 6-digit recovery code does not match. Please double-check the code shown by the owner.',
      );
    }

    const nowIso = new Date().toISOString();
    const updated = await this.persistence.updateRecoveryRecord(
      {
        id: raw.id,
        status: 'handover_pending_confirmation',
        codeVerifiedAt: raw.codeVerifiedAt ?? nowIso,
        codeUsedAt: raw.codeUsedAt ?? nowIso,
        confirmedByFinderAt: raw.confirmedByFinderAt ?? nowIso,
        codeAttempts: 0,
        codeLockedUntil: '',
        ...(input.notes ? { notes: input.notes } : {}),
      },
      idToken,
      actor,
      raw,
    );

    await this.notificationAgent.notifyCodeVerifiedPendingOwner(updated, idToken);

    await this.persistence
      .createAgentEvent(
        {
          jobId: `rec_job_${raw.id}`,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: 'verify_recovery_code',
          summary:
            'Verified 6-digit recovery code in person; awaiting owner physical handover confirmation.',
          outcome: 'handover_pending_confirmation',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return updated;
  }

  public async confirmHandover(
    recoveryId: string,
    input: {
      recoveryCode?: string;
      pickupCode?: string;
      notes?: string;
    },
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<HandoverRecord> {
    const startMs = Date.now();
    const raw = await this.persistence.getStoredRecoveryRaw(recoveryId, idToken);
    if (!raw) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Recovery record not found.');
    }

    if (!isAuthorizedForRecord(actor, [raw.ownerUid, raw.finderUid])) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only involved parties or an administrator can confirm recovery.',
      );
    }

    if (raw.status === 'pending_authorization') {
      throw new AppHttpError(
        409,
        'AWAITING_APPROVAL',
        'Handover must be approved by the finder or an administrator before completion.',
      );
    }

    if (raw.status === 'cancelled' || raw.revokedAt) {
      throw new AppHttpError(
        409,
        'HANDOVER_CANCELLED',
        'This handover authorization has been cancelled.',
      );
    }

    if (raw.status === 'completed') {
      throw new AppHttpError(
        409,
        'CODE_ALREADY_USED',
        'Recovery handover has already been completed.',
      );
    }

    const submittedCode = (input.recoveryCode ?? input.pickupCode ?? '').trim();
    const nowIso = new Date().toISOString();

    let verifiedAt = raw.codeVerifiedAt;
    let finderConfirmedAt = raw.confirmedByFinderAt;
    let ownerConfirmedAt = raw.confirmedByOwnerAt;

    if (submittedCode) {
      if (raw.codeUsedAt || raw.codeVerifiedAt) {
        throw new AppHttpError(
          409,
          'CODE_ALREADY_USED',
          'This recovery code has already been used.',
        );
      }
      if (actor.role !== 'admin' && actor.uid !== raw.finderUid) {
        throw new AppHttpError(
          403,
          'FORBIDDEN',
          'The finder or staff must verify your 6-digit recovery code in person.',
        );
      }

      defaultRateLimiter.checkAndConsume(
        `code_verify:${recoveryId}:${actor.uid}`,
        8,
        60_000,
        'Too many code verification attempts. Please wait briefly before trying again.',
      );

      if (raw.codeLockedUntil && Date.parse(raw.codeLockedUntil) > Date.now()) {
        throw new AppHttpError(
          423,
          'CODE_LOCKED',
          'Code verification is temporarily locked after repeated incorrect tries.',
        );
      }

      if (
        raw.status === 'expired' ||
        (raw.authorizationExpiresAt &&
          Date.parse(raw.authorizationExpiresAt) <= Date.now())
      ) {
        if (raw.status !== 'expired') {
          await this.persistence
            .updateRecoveryRecord({ id: raw.id, status: 'expired' }, idToken, actor, raw)
            .catch(() => undefined);
        }
        throw new AppHttpError(
          410,
          'CODE_EXPIRED',
          'This 6-digit recovery code has expired. Ask the owner to regenerate a fresh code.',
        );
      }

      if (
        !verifyAuthorizationCodeHmac(
          submittedCode,
          raw.authorizationCodeHash ?? '',
          raw.id,
          raw.claimId,
        )
      ) {
        const nextAttempts = (raw.codeAttempts ?? 0) + 1;
        const lockedUntil =
          nextAttempts >= VALIDATION_LIMITS.MAX_RECOVERY_CODE_ATTEMPTS
            ? new Date(
                Date.now() + VALIDATION_LIMITS.RECOVERY_CODE_LOCK_MS,
              ).toISOString()
            : undefined;
        await this.persistence
          .updateRecoveryRecord(
            {
              id: raw.id,
              status: raw.status,
              codeAttempts: nextAttempts,
              ...(lockedUntil ? { codeLockedUntil: lockedUntil } : {}),
            },
            idToken,
            actor,
            raw,
          )
          .catch(() => undefined);

        throw new AppHttpError(
          lockedUntil ? 423 : 400,
          lockedUntil ? 'CODE_LOCKED' : 'INVALID_RECOVERY_CODE',
          lockedUntil
            ? 'Too many incorrect recovery code attempts. Locked for 15 minutes.'
            : 'The 6-digit confirmation code entered does not match.',
        );
      }

      verifiedAt = verifiedAt ?? nowIso;
      finderConfirmedAt = finderConfirmedAt ?? nowIso;
    }

    if (actor.uid === raw.finderUid) {
      if (!verifiedAt) {
        throw new AppHttpError(
          400,
          'RECOVERY_CODE_REQUIRED',
          'Enter and verify the owner’s 6-digit recovery code before confirming release.',
        );
      }
      finderConfirmedAt = finderConfirmedAt ?? nowIso;
    } else if (actor.uid === raw.ownerUid) {
      if (!verifiedAt && raw.status === 'authorized') {
        throw new AppHttpError(
          409,
          'CODE_NOT_VERIFIED_YET',
          'Have the finder or campus desk verify your 6-digit recovery code when handing over the item.',
        );
      }
      ownerConfirmedAt = ownerConfirmedAt ?? nowIso;
    } else if (actor.role === 'admin') {
      if (!verifiedAt) {
        verifiedAt = nowIso;
      }
      finderConfirmedAt = finderConfirmedAt ?? nowIso;
      ownerConfirmedAt = ownerConfirmedAt ?? nowIso;
    }

    const completed = Boolean(
      verifiedAt && finderConfirmedAt && ownerConfirmedAt,
    );

    const updatedRecovery = await this.persistence.updateRecoveryRecord(
      {
        id: raw.id,
        status: completed
          ? 'completed'
          : verifiedAt
            ? 'handover_pending_confirmation'
            : 'authorized',
        ...(verifiedAt ? { codeVerifiedAt: verifiedAt } : {}),
        ...(finderConfirmedAt ? { confirmedByFinderAt: finderConfirmedAt } : {}),
        ...(ownerConfirmedAt ? { confirmedByOwnerAt: ownerConfirmedAt } : {}),
        ...(completed ? { codeUsedAt: nowIso } : {}),
        ...(submittedCode ? { codeAttempts: 0, codeLockedUntil: '' } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
      },
      idToken,
      actor,
      raw,
    );

    const match = await this.persistence
      .getMatchById(raw.matchId, idToken)
      .catch(() => null);

    if (completed) {
      await this.persistence
        .updateMatchStatus(raw.matchId, 'reunited', idToken)
        .catch(() => undefined);

      if (match) {
        await Promise.all([
          this.persistence
            .markReportsRecovered(
              {
                lostReportId: match.lostReportId,
                foundReportId: match.foundReportId,
                recoveryId: updatedRecovery.id,
                ownerUid: raw.ownerUid,
                finderUid: raw.finderUid,
              },
              actor,
              idToken,
            )
            .catch(() => undefined),
          this.persistence
            .closeCompetingClaimsAndMatchesOnRecovery(
              {
                foundReportId: match.foundReportId,
                winningMatchId: match.id,
                winningClaimId: raw.claimId,
              },
              idToken,
            )
            .catch(() => undefined),
        ]);

        const targetReportId =
          actor.uid === raw.ownerUid ? match.lostReportId : match.foundReportId;
        const thread = await this.persistence
          .getClarificationThread(targetReportId, idToken)
          .catch(() => null);
        if (thread && thread.status !== 'resolved') {
          await this.persistence
            .upsertClarificationThread(
              {
                ...thread,
                status: 'resolved',
              },
              idToken,
            )
            .catch(() => undefined);
        }
      }

      await this.notificationAgent.notifyHandoverCompleted(
        updatedRecovery,
        idToken,
      );
    } else if (verifiedAt && !ownerConfirmedAt) {
      await this.notificationAgent.notifyCodeVerifiedPendingOwner(
        updatedRecovery,
        idToken,
      );
    }

    await this.persistence
      .createAgentEvent(
        {
          jobId: match?.investigationId ?? `rec_job_${raw.id}`,
          reportId: match
            ? actor.uid === raw.ownerUid
              ? match.lostReportId
              : match.foundReportId
            : undefined,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: completed ? 'complete_recovery' : 'confirm_handover_step',
          summary: completed
            ? 'Dual handover confirmation complete; item marked as recovered and competing claims closed.'
            : 'Verified recovery code and recorded finder handover step; awaiting owner confirmation.',
          outcome: completed ? 'recovered' : 'handover_pending_confirmation',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return updatedRecovery;
  }

  public async regenerateRecoveryCode(
    recoveryId: string,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<HandoverRecord> {
    const startMs = Date.now();
    defaultRateLimiter.checkAndConsume(
      `code_regen:${recoveryId}:${actor.uid}`,
      5,
      60_000,
      'Please wait briefly before generating another recovery code.',
    );

    const raw = await this.persistence.getStoredRecoveryRaw(recoveryId, idToken);
    if (!raw) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Recovery record not found.');
    }

    if (actor.role !== 'admin' && actor.uid !== raw.ownerUid) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the verified owner can regenerate their 6-digit recovery code.',
      );
    }

    if (raw.status === 'completed' || raw.status === 'cancelled' || raw.codeUsedAt || raw.codeVerifiedAt) {
      throw new AppHttpError(
        409,
        'HANDOVER_FINALIZED',
        'Cannot regenerate a recovery code after handover completion or cancellation.',
      );
    }

    const newCode = generateRecoveryCode();
    const newHash = hmacAuthorizationCode(newCode, raw.id, raw.claimId);
    const newSealed = sealRecoveryCode(newCode, raw.id, raw.ownerUid);
    const nowMs = Date.now();

    const updated = await this.persistence.updateRecoveryRecord(
      {
        id: raw.id,
        status: 'authorized',
        authorizationCodeHash: newHash,
        sealedRecoveryCode: newSealed,
        codeIssuedAt: new Date(nowMs).toISOString(),
        authorizationExpiresAt: new Date(
          nowMs + VALIDATION_LIMITS.RECOVERY_CODE_TTL_MS,
        ).toISOString(),
        codeAttempts: 0,
        codeLockedUntil: '',
      },
      idToken,
      actor,
      raw,
    );

    await this.persistence
      .createAgentEvent(
        {
          jobId: `rec_job_${raw.id}`,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: 'regenerate_recovery_code',
          summary: 'Generated a fresh single-use 6-digit recovery code and invalidated the previous code.',
          outcome: 'authorized',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return updated;
  }

  public async revokeHandover(
    recoveryId: string,
    actor: AuthenticatedActor,
    idToken: string,
    reason?: string,
  ): Promise<HandoverRecord> {
    const startMs = Date.now();
    const raw = await this.persistence.getStoredRecoveryRaw(recoveryId, idToken);
    if (!raw) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Recovery record not found.');
    }

    if (actor.role !== 'admin' && actor.uid !== raw.finderUid) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the finder or an administrator can revoke handover authorization.',
      );
    }

    if (raw.status === 'completed') {
      throw new AppHttpError(
        409,
        'HANDOVER_ALREADY_COMPLETED',
        'Completed recoveries cannot be revoked.',
      );
    }

    const updated = await this.persistence.updateRecoveryRecord(
      {
        id: raw.id,
        status: 'cancelled',
        revokedAt: new Date().toISOString(),
        notes: reason?.trim().slice(0, 500) || 'Handover authorization revoked during review.',
      },
      idToken,
      actor,
      raw,
    );

    await this.persistence
      .updateMatchStatus(raw.matchId, 'under_review', idToken)
      .catch(() => undefined);

    const claim = await this.persistence
      .getClaimById(raw.claimId, idToken)
      .catch(() => null);
    if (claim) {
      await this.persistence
        .updateClaim(
          {
            ...claim,
            status: 'cancelled',
            reviewerNotes:
              reason?.trim().slice(0, 500) ||
              'Handover authorization was revoked.',
          },
          idToken,
        )
        .catch(() => undefined);
    }

    await this.notificationAgent.notifyHandoverRevoked(updated, idToken);

    await this.persistence
      .createAgentEvent(
        {
          jobId: `rec_job_${raw.id}`,
          ownerUid: actor.uid,
          agent: 'recovery_agent',
          action: 'revoke_handover',
          summary: 'Revoked handover authorization and invalidated active recovery code.',
          outcome: 'cancelled',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return updated;
  }
}
