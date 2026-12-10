import {
  INVESTIGATION_ACTIONS,
  type InvestigationAction,
  type MatchConfidenceLevel,
} from '../../shared/constants/domain.ts';
import type {
  ClarificationThread,
  ContradictionFlag,
  MatchCandidate,
  MatchingProfileRecord,
  Report,
} from '../../shared/types/domain.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import {
  GeminiUnavailableError,
  type GeminiImageInput,
  type GeminiInvestigationService,
} from '../services/geminiService.ts';
import { sha256Hex } from '../services/sealedVerification.ts';
import {
  MATCHING_CONFIG,
  type DeterministicPairScore,
  type RankedCandidatePair,
} from './matchingAgent.ts';

export interface EvaluatedCandidateResult {
  match: MatchCandidate;
  lostProfile: MatchingProfileRecord;
  foundProfile: MatchingProfileRecord;
  scores: DeterministicPairScore;
  usedGemini: boolean;
}

export interface AmbiguityDecision {
  isAmbiguous: boolean;
  action: InvestigationAction;
  questions: string[];
  reasonSummary: string;
  candidateMatchIds: string[];
  usedGemini: boolean;
}

const MAX_CLARIFICATION_ROUNDS = 2;

export class InvestigationAgent {
  private readonly persistence: FirestorePersistenceService;
  private readonly gemini: GeminiInvestigationService;

  constructor(
    persistence: FirestorePersistenceService,
    gemini: GeminiInvestigationService,
  ) {
    this.persistence = persistence;
    this.gemini = gemini;
  }

  public async evaluateShortlistedCandidates(params: {
    jobId: string;
    report: Report;
    profile: MatchingProfileRecord;
    ownImages: GeminiImageInput[];
    shortlisted: RankedCandidatePair[];
    idToken: string;
  }): Promise<{
    evaluated: EvaluatedCandidateResult[];
    hadGeminiFailure: boolean;
    topMatchScore: number | null;
  }> {
    const evaluated: EvaluatedCandidateResult[] = [];
    let hadGeminiFailure = false;
    let topMatchScore: number | null = null;

    for (const item of params.shortlisted) {
      const lostProfile =
        params.report.type === 'lost' ? params.profile : item.candidate;
      const foundProfile =
        params.report.type === 'found' ? params.profile : item.candidate;

      const [lostRecovered, foundRecovered] = await Promise.all([
        this.persistence.isReportRecovered(lostProfile.reportId, params.idToken),
        this.persistence.isReportRecovered(foundProfile.reportId, params.idToken),
      ]);
      if (lostRecovered || foundRecovered) {
        continue;
      }

      const existingMatch = await this.persistence.findExistingMatch(
        lostProfile.reportId,
        foundProfile.reportId,
        params.report,
        params.idToken,
      );

      if (existingMatch && existingMatch.status === 'rejected') {
        continue;
      }

      const lostUpdatedMs = Date.parse(lostProfile.updatedAt);
      const foundUpdatedMs = Date.parse(foundProfile.updatedAt);
      const existingUpdatedMs = existingMatch
        ? Date.parse(existingMatch.updatedAt)
        : Number.NaN;
      const pairIsUnchanged =
        Boolean(existingMatch) &&
        !Number.isNaN(existingUpdatedMs) &&
        !Number.isNaN(lostUpdatedMs) &&
        !Number.isNaN(foundUpdatedMs) &&
        Math.max(lostUpdatedMs, foundUpdatedMs) <= existingUpdatedMs;

      if (existingMatch && pairIsUnchanged) {
        const cachedScores: DeterministicPairScore = {
          visualScore: existingMatch.scores.visual,
          semanticScore: existingMatch.scores.semantic,
          spatialScore: existingMatch.scores.spatial,
          temporalScore: existingMatch.scores.temporal,
          distinctiveScore: existingMatch.scores.distinctive,
          overallScore: existingMatch.scores.overall,
          coverageScore: existingMatch.scores.coverageScore,
          confidenceLevel: existingMatch.confidenceLevel ?? 'possible_match',
          supportingSignals: existingMatch.supportingSignals,
          contradictions: existingMatch.contradictions,
          missingEvidenceNotes: existingMatch.missingEvidenceNotes,
          explainableSummary: existingMatch.explainableSummary,
        };
        topMatchScore =
          topMatchScore === null
            ? cachedScores.overallScore
            : Math.max(topMatchScore, cachedScores.overallScore);
        evaluated.push({
          match: existingMatch,
          lostProfile,
          foundProfile,
          scores: cachedScores,
          usedGemini: false,
        });
        await this.persistence.createAgentEvent(
          {
            jobId: params.jobId,
            reportId: params.report.id,
            ownerUid: params.report.reporterUid,
            agent: 'investigation_agent',
            action: 'reuse_cached_pair_evaluation',
            summary: `Reused existing match assessment for "${lostProfile.itemName}" vs "${foundProfile.itemName}" (profiles unchanged).`,
            outcome: cachedScores.confidenceLevel,
            durationMs: 0,
          },
          params.idToken,
        );
        continue;
      }

      const compareStart = Date.now();
      let finalScores: DeterministicPairScore = item.deterministic;
      let usedGeminiComparison = false;

      if (this.gemini.isConfigured()) {
        try {
          const gemResult = await this.gemini.investigateCandidateMatch(
            lostProfile,
            foundProfile,
            params.report.type === 'lost' ? params.ownImages : [],
            params.report.type === 'found' ? params.ownImages : [],
          );
          usedGeminiComparison = true;

          const mergedContradictions: ContradictionFlag[] = [
            ...gemResult.contradictions.map((c, idx) => ({
              id: `gem_c_${idx + 1}`,
              ...c,
            })),
          ];
          for (const detC of item.deterministic.contradictions) {
            if (
              !mergedContradictions.some(
                (mc) => mc.dimension === detC.dimension,
              )
            ) {
              mergedContradictions.push(detC);
            }
          }

          const hasMajorConflict = mergedContradictions.some(
            (c) => c.severity === 'major' || c.severity === 'disqualifying',
          );
          let adjustedOverall = Math.round(gemResult.overallScore);
          if (
            hasMajorConflict &&
            adjustedOverall > MATCHING_CONFIG.thresholds.majorConflictCap
          ) {
            adjustedOverall = Math.max(
              MATCHING_CONFIG.thresholds.majorConflictFloor,
              adjustedOverall - MATCHING_CONFIG.penalties.geminiMajorAdjustment,
            );
          }

          const confidenceLevel: MatchConfidenceLevel | 'no_match' =
            gemResult.confidenceLevel === 'no_match' &&
            item.deterministic.overallScore < MATCHING_CONFIG.thresholds.possibleMatch
              ? 'no_match'
              : adjustedOverall >= MATCHING_CONFIG.thresholds.strongMatch && !hasMajorConflict
                ? 'strong_match'
                : adjustedOverall >= MATCHING_CONFIG.thresholds.possibleMatch
                  ? 'possible_match'
                  : adjustedOverall >= MATCHING_CONFIG.thresholds.weakMatch
                    ? 'weak_match'
                    : 'no_match';

          finalScores = {
            visualScore: Math.round(gemResult.visualScore),
            semanticScore: Math.round(gemResult.semanticScore),
            spatialScore: Math.round(gemResult.spatialScore),
            temporalScore: Math.round(gemResult.temporalScore),
            distinctiveScore: Math.round(gemResult.distinctiveScore),
            overallScore: adjustedOverall,
            coverageScore: Math.round(gemResult.coverageScore),
            confidenceLevel,
            supportingSignals: gemResult.supportingSignals.slice(0, 5),
            contradictions: mergedContradictions,
            missingEvidenceNotes:
              gemResult.missingEvidenceNotes.length > 0
                ? gemResult.missingEvidenceNotes
                : item.deterministic.missingEvidenceNotes,
            explainableSummary: gemResult.explainableSummary,
          };
        } catch (err) {
          if (err instanceof GeminiUnavailableError) {
            hadGeminiFailure = true;
          }
        }
      }

      if (
        finalScores.confidenceLevel === 'no_match' ||
        finalScores.overallScore < MATCHING_CONFIG.thresholds.persistMin
      ) {
        continue;
      }

      topMatchScore =
        topMatchScore === null
          ? finalScores.overallScore
          : Math.max(topMatchScore, finalScores.overallScore);

      const matchId =
        existingMatch?.id ??
        `mat_${sha256Hex(`${lostProfile.reportId}:${foundProfile.reportId}`).slice(0, 20)}`;

      const hasContradiction = finalScores.contradictions.some(
        (c) => c.severity === 'major' || c.severity === 'disqualifying',
      );

      const savedMatch = await this.persistence.upsertMatchCandidate(
        {
          id: matchId,
          investigationId: params.jobId,
          lostReportId: lostProfile.reportId,
          foundReportId: foundProfile.reportId,
          ownerUid: lostProfile.reporterUid,
          finderUid: foundProfile.reporterUid,
          status: hasContradiction ? 'contradiction_flagged' : 'candidate',
          confidenceLevel: finalScores.confidenceLevel,
          scores: {
            visual: finalScores.visualScore,
            semantic: finalScores.semanticScore,
            spatial: finalScores.spatialScore,
            temporal: finalScores.temporalScore,
            distinctive: finalScores.distinctiveScore,
            overall: finalScores.overallScore,
            coverageScore: finalScores.coverageScore,
          },
          contradictions: finalScores.contradictions,
          supportingSignals: finalScores.supportingSignals,
          missingEvidenceNotes: finalScores.missingEvidenceNotes,
          explainableSummary: finalScores.explainableSummary,
          lostSummary: {
            title: lostProfile.itemName,
            venueLabel: lostProfile.venueLabel,
            campusZone: lostProfile.campusZone,
            occurredAt: lostProfile.occurredAt,
            hasPhoto: lostProfile.hasPhoto,
            categoryHint: lostProfile.canonicalCategory,
          },
          foundSummary: {
            title: foundProfile.itemName,
            venueLabel: foundProfile.venueLabel,
            campusZone: foundProfile.campusZone,
            occurredAt: foundProfile.occurredAt,
            hasPhoto: foundProfile.hasPhoto,
            categoryHint: foundProfile.canonicalCategory,
            ...(foundProfile.storageLocation
              ? { storageLocation: foundProfile.storageLocation }
              : {}),
          },
        },
        params.idToken,
      );

      evaluated.push({
        match: savedMatch,
        lostProfile,
        foundProfile,
        scores: finalScores,
        usedGemini: usedGeminiComparison,
      });

      await this.persistence.createAgentEvent(
        {
          jobId: params.jobId,
          reportId: params.report.id,
          ownerUid: params.report.reporterUid,
          agent: 'investigation_agent',
          action: 'evaluate_candidate_pair',
          summary: `${usedGeminiComparison ? 'Gemini investigated' : 'Evaluated'} "${lostProfile.itemName}" vs "${foundProfile.itemName}" (${finalScores.confidenceLevel.replace('_', ' ')}, ${finalScores.contradictions.length} contradiction(s)).`,
          outcome: hasContradiction
            ? 'contradiction_flagged'
            : finalScores.confidenceLevel,
          durationMs: Date.now() - compareStart,
        },
        params.idToken,
      );
    }

    return {
      evaluated,
      hadGeminiFailure,
      topMatchScore,
    };
  }

  public async assessAmbiguityAndDecide(params: {
    report: Report;
    profile: MatchingProfileRecord;
    evaluated: EvaluatedCandidateResult[];
    existingClarification: ClarificationThread | null;
    missingSignals: string[];
  }): Promise<AmbiguityDecision> {
    const sorted = [...params.evaluated].sort(
      (a, b) => b.scores.overallScore - a.scores.overallScore,
    );

    const hasAlreadyAnswered =
      params.existingClarification !== null &&
      (params.existingClarification.status === 'answered' ||
        params.existingClarification.status === 'skipped' ||
        params.existingClarification.status === 'resolved');
    const currentRound = params.existingClarification?.round ?? 0;
    const canAskClarification =
      currentRound < MAX_CLARIFICATION_ROUNDS &&
      !(
        params.existingClarification &&
        params.existingClarification.status === 'skipped' &&
        currentRound >= 1
      ) &&
      !hasAlreadyAnswered;

    if (sorted.length === 0) {
      // No matches yet; ask for more info only if report is very thin & never asked yet
      const isVeryThin =
        params.profile.zeroPhotoMode &&
        params.profile.visibleFeatures.length === 0 &&
        params.profile.brand === 'unknown' &&
        currentRound === 0 &&
        params.existingClarification === null;

      if (isVeryThin && params.report.type === 'lost') {
        return {
          isAmbiguous: true,
          action: INVESTIGATION_ACTIONS.REQUEST_PHOTO,
          questions: [
            'Do you have any brand, color, sticker, or mark details (or a photo) that would help recognize your item?',
          ],
          reasonSummary:
            'Adding a distinctive detail or photo can help us spot a match faster.',
          candidateMatchIds: [],
          usedGemini: false,
        };
      }

      return {
        isAmbiguous: false,
        action: INVESTIGATION_ACTIONS.CONTINUE_SEARCHING,
        questions: [],
        reasonSummary: 'No close matches found yet; continuing background search.',
        candidateMatchIds: [],
        usedGemini: false,
      };
    }

    const top = sorted[0];
    const second = sorted[1];
    const closeTopTwo =
      Boolean(second) &&
      top.scores.overallScore - second.scores.overallScore <= 12;
    const lowCoverage = top.scores.coverageScore < 65;
    const shouldDisambiguate =
      canAskClarification &&
      ((sorted.length >= 2 && closeTopTwo) ||
        (lowCoverage && params.profile.visibleFeatures.length === 0));

    if (shouldDisambiguate) {
      let questions: string[] = [];
      let reasonSummary =
        sorted.length >= 2
          ? `We found ${sorted.length} similar items and need one quick detail to narrow them down.`
          : 'A little more detail about marks, brand, or accessories will help confirm this match.';
      let action: InvestigationAction = params.profile.zeroPhotoMode
        ? INVESTIGATION_ACTIONS.REQUEST_PHOTO
        : INVESTIGATION_ACTIONS.REQUEST_ADDITIONAL_DETAILS;
      let usedGemini = false;

      if (this.gemini.isConfigured() && this.gemini.generateClarificationQuestions) {
        try {
          const gemDisambig = await this.gemini.generateClarificationQuestions({
            triggerReport: params.profile,
            candidates: sorted.slice(0, 4).map((e) => ({
              profile:
                params.report.type === 'lost' ? e.foundProfile : e.lostProfile,
              overallScore: e.scores.overallScore,
              coverageScore: e.scores.coverageScore,
            })),
          });
          usedGemini = true;
          questions = gemDisambig.questions.slice(0, 2);
          reasonSummary = gemDisambig.reasonSummary;
          if (gemDisambig.requestPhotoRecommended && params.profile.zeroPhotoMode) {
            action = INVESTIGATION_ACTIONS.REQUEST_PHOTO;
          } else {
            action = INVESTIGATION_ACTIONS.REQUEST_ADDITIONAL_DETAILS;
          }
        } catch {
          // Deterministic non-leaking fallback below
        }
      }

      if (questions.length === 0) {
        questions = buildNonLeakingClarificationQuestions(
          params.profile,
          params.missingSignals,
          sorted.length,
        );
      }

      // Guardrail: Ensure candidate secrets/clues are not verbatim leaked
      questions = sanitizeQuestionsAgainstLeaks(
        questions,
        sorted.map((e) =>
          params.report.type === 'lost' ? e.foundProfile : e.lostProfile,
        ),
      );

      return {
        isAmbiguous: true,
        action,
        questions,
        reasonSummary,
        candidateMatchIds: sorted.slice(0, 4).map((e) => e.match.id),
        usedGemini,
      };
    }

    const anyMajorContradiction = top.scores.contradictions.some(
      (c) => c.severity === 'major' || c.severity === 'disqualifying',
    );
    return {
      isAmbiguous: false,
      action: anyMajorContradiction
        ? INVESTIGATION_ACTIONS.ESCALATE_HUMAN_REVIEW
        : INVESTIGATION_ACTIONS.NOTIFY_OWNER,
      questions: [],
      reasonSummary: anyMajorContradiction
        ? 'Potential match has conflicting details flagged for verification.'
        : 'Match identified and ready for owner review.',
      candidateMatchIds: sorted.slice(0, 4).map((e) => e.match.id),
      usedGemini: false,
    };
  }
}

function buildNonLeakingClarificationQuestions(
  profile: MatchingProfileRecord,
  missingSignals: string[],
  candidateCount: number,
): string[] {
  const qs: string[] = [];
  if (candidateCount >= 2) {
    if (profile.canonicalCategory === 'accessories' || profile.itemName.toLowerCase().includes('bottle')) {
      qs.push(
        'What type or color of cap/lid does your item have, and are there any stickers, dents, or brand markings?',
      );
    } else if (profile.canonicalCategory === 'bags_luggage') {
      qs.push(
        'Does your bag have any distinctive zipper pulls, keychains, patches, or brand logo details?',
      );
    } else {
      qs.push(
        'Are there any distinctive stickers, scratches, engravings, straps, or case details that set your item apart?',
      );
    }
  } else {
    if (missingSignals.includes('brand') || profile.brand === 'unknown') {
      qs.push(
        'Do you remember the brand or model name, or any markings printed on the item?',
      );
    }
    if (missingSignals.includes('distinctive_marks') || profile.visibleFeatures.length === 0) {
      qs.push(
        'Are there any stickers, scratches, or accessories attached to the item?',
      );
    }
  }

  if (qs.length === 0) {
    qs.push(
      'Can you share one additional visual detail, brand, or accessory that helps identify your item?',
    );
  }
  return qs.slice(0, 2);
}

function sanitizeQuestionsAgainstLeaks(
  questions: string[],
  candidateProfiles: MatchingProfileRecord[],
): string[] {
  const forbiddenTokens = new Set<string>();
  for (const p of candidateProfiles) {
    if (p.brand && p.brand !== 'unknown' && p.brand.length >= 3) {
      forbiddenTokens.add(p.brand.toLowerCase());
    }
    for (const feat of p.visibleFeatures) {
      for (const word of feat.toLowerCase().split(/\s+/)) {
        if (word.length >= 4 && !['case', 'strap', 'mark', 'lid', 'cap'].includes(word)) {
          forbiddenTokens.add(word);
        }
      }
    }
  }

  return questions.map((q) => {
    const lower = q.toLowerCase();
    for (const tok of forbiddenTokens) {
      if (lower.includes(tok) && lower.includes('?')) {
        return 'Can you describe any distinctive brand, cap/lid style, stickers, or wear marks on your item?';
      }
    }
    return q;
  });
}
