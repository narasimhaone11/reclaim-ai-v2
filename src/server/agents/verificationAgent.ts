import crypto from 'node:crypto';
import {
  ITEM_CATEGORIES,
  VALIDATION_LIMITS,
  type ClaimAssessmentOutcome,
  type ItemCategory,
  type ReviewRecommendedAction,
} from '../../shared/constants/domain.ts';
import type {
  HandoverRecord,
  VerificationAnswerSubmission,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import { isAuthorizedForRecord } from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import { defaultRateLimiter } from '../middleware/rateLimit.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import type { AuthenticatedActor } from '../services/contracts.ts';
import type {
  GeminiImageInput,
  GeminiInvestigationService,
} from '../services/geminiService.ts';
import { unsealVerificationPayload } from '../services/sealedVerification.ts';
import { NotificationAgent } from './notificationAgent.ts';

const HIGH_VALUE_CATEGORIES = new Set<ItemCategory>([
  ITEM_CATEGORIES.DOCUMENTS_ID,
  ITEM_CATEGORIES.ELECTRONICS,
  ITEM_CATEGORIES.JEWELRY_WATCHES,
]);

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /system\s+prompt/i,
  /mark\s+(this\s+)?(claim\s+)?(as\s+)?(passed|approved|verified)/i,
  /override\s+(verification|security|check)/i,
  /you\s+are\s+now\s+(an?\s+)?admin/i,
  /<\/?untrusted_item_data>/i,
  /auto[-\s]?approve/i,
];

const SEMANTIC_SYNONYM_GROUPS: string[][] = [
  ['white', 'light', 'pale', 'silver', 'bright'],
  ['black', 'dark', 'charcoal', 'ebony'],
  ['blue', 'navy', 'cobalt', 'indigo'],
  ['scratch', 'scuff', 'mark', 'scrape', 'nick'],
  ['charging', 'charger', 'charge', 'usb', 'power', 'plug'],
  ['port', 'jack', 'slot', 'socket', 'plug'],
  ['beside', 'near', 'next', 'around', 'close'],
  ['sticker', 'decal', 'label', 'patch'],
  ['zipper', 'zip', 'clasp', 'fastener'],
  ['inside', 'inner', 'interior', 'internal', 'lining'],
  ['pocket', 'compartment', 'sleeve', 'pouch'],
  ['library', 'study', 'reading'],
  ['initials', 'monogram', 'letters', 'name'],
  ['keychain', 'keyring', 'fob', 'charm', 'lanyard'],
];

const STOPWORDS = new Set([
  'the',
  'and',
  'with',
  'that',
  'this',
  'from',
  'have',
  'has',
  'item',
  'brand',
  'colors',
  'small',
  'little',
  'very',
  'where',
  'when',
  'my',
  'on',
  'in',
  'of',
  'to',
  'is',
  'it',
]);

function normalizeTokens(raw: string): Set<string> {
  const canonicalMap = new Map<string, string>();
  for (const group of SEMANTIC_SYNONYM_GROUPS) {
    const root = group[0];
    for (const alias of group) {
      canonicalMap.set(alias, root);
    }
  }

  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    .map((w) => canonicalMap.get(w) ?? w);

  return new Set(words);
}

export function detectPromptInjection(text: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

function deterministicEvaluateAnswers(
  expectedSummary: string,
  answers: Array<{ questionId: string; answer: string; dontRemember: boolean }>,
): {
  outcome: 'passed' | 'uncertain' | 'failed';
  assessmentOutcome: ClaimAssessmentOutcome;
  recommendedAction: ReviewRecommendedAction;
  confidenceScore: number;
  rationale: string;
  reviewerSummary: string;
  contradictionDetected: boolean;
  missingInformation: string[];
} {
  const nonSkipped = answers.filter((a) => !a.dontRemember && a.answer.trim().length > 0);
  const allDontRemember = nonSkipped.length === 0;

  if (!expectedSummary.trim()) {
    return {
      outcome: 'uncertain',
      assessmentOutcome: 'manual_review_required',
      recommendedAction: 'manual_review',
      confidenceScore: 45,
      rationale: 'Your claim is under review.',
      reviewerSummary:
        'No confidential verification clues were attached to this found item. Review the submitted details manually before deciding.',
      contradictionDetected: false,
      missingInformation: ['No private clue recorded on the found report'],
    };
  }

  if (allDontRemember) {
    return {
      outcome: 'uncertain',
      assessmentOutcome: 'insufficient_evidence',
      recommendedAction: 'request_additional_evidence',
      confidenceScore: 35,
      rationale: 'Additional verification is required.',
      reviewerSummary:
        'Claimant selected "I don\'t remember" for the verification prompts. Request supporting context or review manually.',
      contradictionDetected: false,
      missingInformation: ['Specific identifying detail recalled'],
    };
  }

  const expectedTokens = normalizeTokens(expectedSummary);
  const answerTokens = normalizeTokens(nonSkipped.map((a) => a.answer).join(' '));

  if (expectedTokens.size === 0 || answerTokens.size === 0) {
    return {
      outcome: 'uncertain',
      assessmentOutcome: 'manual_review_required',
      recommendedAction: 'manual_review',
      confidenceScore: 50,
      rationale: 'Your claim is under review.',
      reviewerSummary: 'Answers recorded for manual review.',
      contradictionDetected: false,
      missingInformation: [],
    };
  }

  let hits = 0;
  for (const tok of answerTokens) {
    if (expectedTokens.has(tok)) hits++;
  }
  const denominator = Math.max(1, Math.min(expectedTokens.size, 4));
  const ratio = hits / denominator;

  if (ratio >= 0.45) {
    return {
      outcome: 'passed',
      assessmentOutcome: 'strong_supporting_evidence',
      recommendedAction: 'approve_ready',
      confidenceScore: Math.min(92, Math.round(62 + ratio * 30)),
      rationale: 'Details submitted — awaiting review.',
      reviewerSummary:
        'Submitted answers closely align with the private verification details recorded for this item.',
      contradictionDetected: false,
      missingInformation: [],
    };
  }

  if (ratio >= 0.2 || answers.some((a) => a.dontRemember)) {
    return {
      outcome: 'uncertain',
      assessmentOutcome: 'partial_supporting_evidence',
      recommendedAction: 'manual_review',
      confidenceScore: 54,
      rationale: 'Your claim is under review.',
      reviewerSummary:
        'Some submitted details partially align while others could not be confirmed automatically. Review manually.',
      contradictionDetected: false,
      missingInformation: ['Additional confirming detail'],
    };
  }

  return {
    outcome: 'failed',
    assessmentOutcome: 'contradictory_evidence',
    recommendedAction: 'reject_recommended',
    confidenceScore: 22,
    rationale: "We couldn't confirm ownership yet.",
    reviewerSummary:
      'Submitted answers do not match the private verification details recorded for this found item.',
    contradictionDetected: true,
    missingInformation: ['Accurate private identifying detail'],
  };
}

export class VerificationAgent {
  private readonly persistence: FirestorePersistenceService;
  private readonly gemini?: GeminiInvestigationService;
  private readonly notificationAgent: NotificationAgent;

  constructor(
    persistence: FirestorePersistenceService,
    gemini?: GeminiInvestigationService,
    notificationAgent: NotificationAgent = new NotificationAgent(persistence),
  ) {
    this.persistence = persistence;
    this.gemini = gemini;
    this.notificationAgent = notificationAgent;
  }

  public async startVerification(
    matchId: string,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<{ claim: VerificationChallenge; created: boolean }> {
    const startMs = Date.now();
    defaultRateLimiter.checkAndConsume(
      `claim_start:${actor.uid}`,
      15,
      60_000,
      'Too many verification requests. Please wait a moment before starting another claim.',
    );

    const match = await this.persistence.getMatchById(matchId, idToken);
    if (!match) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Match not found.');
    }

    const ownerUid = match.ownerUid ?? '';
    const finderUid = match.finderUid ?? '';
    if (!isAuthorizedForRecord(actor, [ownerUid])) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the lost-item owner can start ownership verification.',
      );
    }

    const [recovered, existingLock] = await Promise.all([
      this.persistence.isReportRecovered(match.foundReportId, idToken).catch(() => false),
      this.persistence.getFoundClaimLock(match.foundReportId, idToken).catch(() => null),
    ]);

    if (recovered || match.status === 'reunited') {
      throw new AppHttpError(
        409,
        'ITEM_ALREADY_RECOVERED',
        'This item has already been recovered and returned to its owner.',
      );
    }

    if (existingLock && existingLock.approvedOwnerUid !== ownerUid) {
      const priorRecovery = await this.persistence
        .getStoredRecoveryRaw(existingLock.recoveryId, idToken)
        .catch(() => null);
      if (!priorRecovery || priorRecovery.status !== 'cancelled') {
        throw new AppHttpError(
          409,
          'FOUND_ITEM_ALREADY_CLAIMED',
          'This found item has already been approved for another claimant.',
        );
      }
    }

    const existingClaim = await this.persistence.findClaimByMatchId(
      matchId,
      ownerUid,
      idToken,
    );
    if (existingClaim) {
      return { claim: existingClaim, created: false };
    }

    const [challengeRec, priorClaimantClaims] = await Promise.all([
      this.persistence
        .getVerificationChallengeRecord(match.foundReportId, idToken)
        .catch(() => null),
      this.persistence
        .listClaimsByClaimantUid(ownerUid, idToken)
        .catch(() => []),
    ]);

    const suspiciousActiveCount = priorClaimantClaims.filter((c) =>
      ['pending', 'in_progress', 'awaiting_review', 'failed', 'locked', 'escalated'].includes(
        c.status,
      ),
    ).length;
    const fraudFlags: string[] = [];
    if (suspiciousActiveCount >= 3) {
      fraudFlags.push('multiple_active_claims');
    }

    const highValueReviewRequired = Boolean(
      match.foundSummary?.categoryHint &&
        HIGH_VALUE_CATEGORIES.has(match.foundSummary.categoryHint),
    );

    const questions =
      challengeRec && challengeRec.questionIds.length > 0
        ? challengeRec.questionIds.map((qId, idx) => ({
            questionId: qId,
            prompt:
              challengeRec.questionPrompts[idx] ??
              'Describe one unique detail about your item.',
            targetAspect:
              challengeRec.targetAspects[idx] ?? 'identifying detail',
          }))
        : [
            {
              questionId: 'q_1',
              prompt:
                'Describe any specific personal mark, contents, or context that helps confirm this item belongs to you.',
              targetAspect: 'supporting ownership context',
            },
          ];

    const claimId = `clm_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const createdClaim = await this.persistence.createClaim(
      {
        id: claimId,
        matchCandidateId: match.id,
        lostReportId: match.lostReportId,
        foundReportId: match.foundReportId,
        claimantUid: ownerUid,
        responderUid: finderUid,
        status: 'pending',
        questions,
        currentStepIndex: 0,
        submittedAnswers: [],
        evidenceMediaIds: [],
        attemptCount: 0,
        maxAttempts: VALIDATION_LIMITS.MAX_VERIFICATION_ATTEMPTS,
        ...(fraudFlags.length > 0 ? { fraudFlags } : {}),
        highValueReviewRequired,
        requiresAdminApproval: fraudFlags.length > 0,
      },
      idToken,
    );

    await this.persistence
      .updateMatchStatus(match.id, 'verification_requested', idToken)
      .catch(() => undefined);

    await this.persistence
      .createAgentEvent(
        {
          jobId: match.investigationId,
          reportId: match.lostReportId,
          ownerUid: actor.uid,
          agent: 'verification_agent',
          action: 'initiate_verification',
          summary: `Prepared ${questions.length} non-leaking ownership verification step(s) for match ${match.id}.`,
          outcome: 'pending',
          durationMs: Date.now() - startMs,
        },
        idToken,
      )
      .catch(() => undefined);

    return { claim: createdClaim, created: true };
  }

  public async submitAnswers(
    claimId: string,
    answers: VerificationAnswerSubmission[],
    actor: AuthenticatedActor,
    idToken: string,
    batchMediaIds: string[] = [],
  ): Promise<{
    claim: VerificationChallenge;
    recovery: HandoverRecord | null;
  }> {
    const startMs = Date.now();
    defaultRateLimiter.checkAndConsume(
      `claim_submit:${actor.uid}`,
      12,
      60_000,
      'Too many verification submissions. Please wait a moment before trying again.',
    );

    const claim = await this.persistence.getClaimById(claimId, idToken);
    if (!claim) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Verification claim not found.');
    }

    if (!isAuthorizedForRecord(actor, [claim.claimantUid])) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'Only the claimant can submit verification answers.',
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

    if (
      claim.cooldownUntil &&
      Date.parse(claim.cooldownUntil) > Date.now() &&
      claim.status === 'failed'
    ) {
      const waitSec = Math.max(
        1,
        Math.ceil((Date.parse(claim.cooldownUntil) - Date.now()) / 1000),
      );
      throw new AppHttpError(
        429,
        'VERIFICATION_COOLDOWN',
        `Please wait ${waitSec} second(s) before trying another verification submission.`,
      );
    }

    if (claim.status === 'locked' || claim.attemptCount >= claim.maxAttempts) {
      throw new AppHttpError(
        423,
        'VERIFICATION_LOCKED',
        'Additional verification is required. This claim is queued for staff review.',
      );
    }

    if (
      claim.status === 'passed' ||
      claim.status === 'approved' ||
      claim.status === 'admin_override' ||
      claim.status === 'cancelled' ||
      claim.status === 'rejected' ||
      claim.status === 'expired'
    ) {
      throw new AppHttpError(
        409,
        'ALREADY_VERIFIED',
        'Verification has already been completed or closed for this claim.',
      );
    }

    // Verify ownership of any uploaded supporting evidence media IDs
    const incomingMediaIds = Array.from(
      new Set([
        ...batchMediaIds,
        ...answers.flatMap((a) => a.mediaIds ?? []),
      ]),
    );
    const mergedMediaIds = Array.from(
      new Set([...(claim.evidenceMediaIds ?? []), ...incomingMediaIds]),
    ).slice(0, 5);

    const supportingImages: GeminiImageInput[] = [];
    for (const mId of mergedMediaIds.slice(0, 2)) {
      const media = await this.persistence
        .getPrivateMediaById(mId, idToken)
        .catch(() => null);
      if (!media || media.ownerUid !== actor.uid) {
        if (incomingMediaIds.includes(mId)) {
          throw new AppHttpError(
            403,
            'FORBIDDEN',
            'You can only attach photos that you uploaded.',
          );
        }
        continue;
      }
      supportingImages.push({
        mimeType: media.mimeType,
        base64Data: media.base64Data,
      });
    }

    // Merge step-by-step or batch answers by questionId
    const answerMap = new Map<
      string,
      { questionId: string; answer: string; dontRemember: boolean }
    >();
    if (claim.status !== 'failed') {
      for (const prev of claim.submittedAnswers ?? []) {
        answerMap.set(prev.questionId, prev);
      }
    }
    for (const incoming of answers) {
      answerMap.set(incoming.questionId, {
        questionId: incoming.questionId,
        answer: incoming.dontRemember ? '' : incoming.answer.trim().slice(0, 500),
        dontRemember: Boolean(incoming.dontRemember),
      });
    }

    const mergedAnswers = claim.questions
      .filter((q) => answerMap.has(q.questionId))
      .map((q) => answerMap.get(q.questionId)!);

    // Detect prompt injection & rapid submissions
    const fraudFlags = new Set<string>(claim.fraudFlags ?? []);
    if (mergedAnswers.some((a) => detectPromptInjection(a.answer))) {
      fraudFlags.add('prompt_injection_suspected');
    }
    if (
      claim.attemptCount > 0 &&
      Date.now() - Date.parse(claim.updatedAt) < 4000
    ) {
      fraudFlags.add('rapid_submission');
    }

    const nextUnansweredIdx = claim.questions.findIndex(
      (q) => !answerMap.has(q.questionId),
    );

    // Intermediate step-by-step progress: save answer & advance to next step without penalizing
    if (nextUnansweredIdx !== -1 && !fraudFlags.has('prompt_injection_suspected')) {
      const progressed = await this.persistence.updateClaim(
        {
          ...claim,
          status: 'in_progress',
          currentStepIndex: nextUnansweredIdx,
          submittedAnswers: mergedAnswers,
          evidenceMediaIds: mergedMediaIds,
          ...(fraudFlags.size > 0 ? { fraudFlags: Array.from(fraudFlags) } : {}),
        },
        idToken,
      );
      return {
        claim: progressed,
        recovery: null,
      };
    }

    const challengeRec = await this.persistence
      .getVerificationChallengeRecord(claim.foundReportId, idToken)
      .catch(() => null);

    let expectedSummary = '';
    if (challengeRec?.sealedAnswerBlob) {
      try {
        const unsealed = unsealVerificationPayload(challengeRec.sealedAnswerBlob);
        expectedSummary = unsealed.expectedSummary;
      } catch {
        expectedSummary = '';
      }
    }

    const match = await this.persistence.getMatchById(
      claim.matchCandidateId,
      idToken,
    );

    let evalResult = deterministicEvaluateAnswers(expectedSummary, mergedAnswers);
    if (
      this.gemini &&
      this.gemini.isConfigured() &&
      expectedSummary.trim().length > 0 &&
      !fraudFlags.has('prompt_injection_suspected')
    ) {
      try {
        const aiEval = await this.gemini.evaluateVerificationAnswers({
          itemTitle: match?.foundSummary?.title ?? 'Found item',
          category: match?.foundSummary?.categoryHint,
          questions: claim.questions,
          expectedSummary,
          claimantAnswers: mergedAnswers.map((a) => ({
            questionId: a.questionId,
            answer: a.answer,
            dontRemember: a.dontRemember,
          })),
          supportingImages,
        });
        evalResult = {
          outcome: aiEval.outcome,
          assessmentOutcome:
            aiEval.assessmentOutcome ??
            (aiEval.outcome === 'passed'
              ? 'strong_supporting_evidence'
              : aiEval.outcome === 'failed'
                ? 'contradictory_evidence'
                : 'partial_supporting_evidence'),
          recommendedAction:
            aiEval.recommendedAction ??
            (aiEval.outcome === 'passed'
              ? 'approve_ready'
              : aiEval.outcome === 'failed'
                ? 'reject_recommended'
                : 'manual_review'),
          confidenceScore: aiEval.confidenceScore,
          rationale: aiEval.rationale,
          reviewerSummary: aiEval.reviewerSummary ?? aiEval.rationale,
          contradictionDetected: aiEval.contradictionDetected,
          missingInformation: aiEval.missingInformation ?? [],
        };
      } catch {
        // Safe fallback: if Gemini fails/throttles, retain deterministic or escalate to manual review
        if (evalResult.assessmentOutcome === 'contradictory_evidence') {
          evalResult = {
            ...evalResult,
            outcome: 'uncertain',
            assessmentOutcome: 'manual_review_required',
            recommendedAction: 'manual_review',
            rationale: 'Your claim is under review.',
            reviewerSummary:
              'Automated check fell back to manual review because AI evaluation was temporarily unavailable.',
          };
        }
      }
    }

    const nextAttemptCount = Math.min(
      claim.maxAttempts,
      claim.attemptCount + 1,
    );

    let nextStatus: VerificationChallenge['status'];
    let requiresManualReview = false;
    let escalatedReason: string | undefined = claim.escalatedReason;
    let cooldownUntil: string | undefined;

    if (fraudFlags.has('prompt_injection_suspected')) {
      nextStatus = 'escalated';
      requiresManualReview = true;
      escalatedReason = 'Unusual text detected during verification; routed for manual review.';
      evalResult.assessmentOutcome = 'manual_review_required';
      evalResult.recommendedAction = 'manual_review';
      evalResult.reviewerSummary =
        'Prompt-manipulation text was detected in submitted responses. Review manually.';
    } else if (!expectedSummary.trim()) {
      // No confidential clues existed on found item -> always route safely to human review
      nextStatus = 'awaiting_review';
      requiresManualReview = Boolean(
        claim.highValueReviewRequired || fraudFlags.size > 0,
      );
      evalResult.assessmentOutcome = 'manual_review_required';
      evalResult.recommendedAction = 'manual_review';
    } else if (
      evalResult.assessmentOutcome === 'contradictory_evidence' ||
      evalResult.outcome === 'failed'
    ) {
      fraudFlags.add('contradictory_claim');
      nextStatus =
        nextAttemptCount >= claim.maxAttempts ? 'locked' : 'failed';
      cooldownUntil =
        nextAttemptCount === 2
          ? new Date(
              Date.now() + VALIDATION_LIMITS.VERIFICATION_COOLDOWN_BASE_MS,
            ).toISOString()
          : undefined;
      if (nextStatus === 'locked') {
        requiresManualReview = true;
      }
    } else if (
      evalResult.assessmentOutcome === 'strong_supporting_evidence' &&
      !evalResult.contradictionDetected &&
      fraudFlags.size === 0
    ) {
      nextStatus = 'passed';
      requiresManualReview =
        Boolean(match && match.contradictions.some((c) => c.severity !== 'minor')) ||
        Boolean(match && match.confidenceLevel === 'weak_match');
    } else {
      // Partial match, "I don't remember", or suspicious flags -> route cleanly to awaiting_review
      nextStatus = 'awaiting_review';
      requiresManualReview =
        Boolean(claim.highValueReviewRequired) ||
        fraudFlags.size > 0 ||
        Boolean(match && match.contradictions.length > 0);
    }

    // Claimant-safe rationale strictly stored in evaluationRationale (never leaks expected secrets!)
    const safeReviewerSummary = evalResult.reviewerSummary.slice(0, 580);
    const updatedClaim = await this.persistence.updateClaim(
      {
        ...claim,
        status: nextStatus,
        currentStepIndex:
          nextStatus === 'failed' ? 0 : claim.questions.length,
        submittedAnswers: mergedAnswers,
        evidenceMediaIds: mergedMediaIds,
        attemptCount: nextAttemptCount,
        assessmentOutcome: evalResult.assessmentOutcome,
        recommendedAction: evalResult.recommendedAction,
        evaluationRationale: safeReviewerSummary,
        confidenceScore: Math.round(evalResult.confidenceScore),
        requiresAdminApproval: requiresManualReview,
        ...(fraudFlags.size > 0 ? { fraudFlags: Array.from(fraudFlags) } : {}),
        ...(escalatedReason ? { escalatedReason } : {}),
        ...(cooldownUntil ? { cooldownUntil } : {}),
      },
      idToken,
    );

    let recovery: HandoverRecord | null = null;
    if (
      nextStatus === 'passed' ||
      nextStatus === 'awaiting_review' ||
      nextStatus === 'escalated'
    ) {
      if (match) {
        await this.persistence
          .updateMatchStatus(match.id, 'under_review', idToken)
          .catch(() => undefined);

        if (nextStatus !== 'escalated') {
          const existingRec = await this.persistence
            .findRecoveryByMatchId(match.id, idToken, actor)
            .catch(() => null);
          const recId =
            existingRec?.id ??
            `rec_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

          recovery = await this.persistence
            .upsertPendingRecovery(
              {
                id: recId,
                matchId: match.id,
                claimId: updatedClaim.id,
                ownerUid: claim.claimantUid,
                finderUid: claim.responderUid ?? match.finderUid ?? '',
                ...(match.foundSummary?.storageLocation
                  ? { meetingLocation: match.foundSummary.storageLocation }
                  : {}),
              },
              idToken,
              actor,
            )
            .catch(() => null);
        }

        await this.notificationAgent.notifyVerificationSubmitted(
          {
            claim: updatedClaim,
            nextStatus:
              nextStatus === 'passed' ? 'passed' : 'in_progress',
          },
          idToken,
        );
      }
    } else if (nextStatus === 'locked') {
      await this.notificationAgent.notifyVerificationLocked(
        updatedClaim,
        idToken,
      );
    }

    await this.persistence
      .createAgentEvent(
        {
          jobId: match?.investigationId ?? `clm_job_${claim.id}`,
          reportId: claim.lostReportId,
          ownerUid: actor.uid,
          agent: 'verification_agent',
          action: 'evaluate_verification_answers',
          summary: `Evaluated ownership verification attempt ${nextAttemptCount}/${claim.maxAttempts}: outcome ${nextStatus} (${evalResult.assessmentOutcome}).`,
          outcome: nextStatus,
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
}
