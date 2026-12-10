import {
  ITEM_CATEGORIES,
  type ItemCategory,
  type MatchConfidenceLevel,
} from '../../shared/constants/domain.ts';
import type {
  ContradictionFlag,
  MatchingProfileRecord,
  Report,
} from '../../shared/types/domain.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import {
  jaccardSimilarity,
  normalizeColor,
  tokenizeNormalized,
} from './evidenceAgent.ts';

export const COMPATIBLE_CATEGORIES: Record<ItemCategory, ItemCategory[]> = {
  electronics: ['electronics', 'accessories', 'other'],
  accessories: [
    'accessories',
    'electronics',
    'jewelry_watches',
    'bags_luggage',
    'other',
  ],
  documents_id: ['documents_id', 'accessories', 'other'],
  keys: ['keys', 'accessories', 'other'],
  bags_luggage: ['bags_luggage', 'accessories', 'other'],
  clothing: ['clothing', 'accessories', 'other'],
  jewelry_watches: ['jewelry_watches', 'accessories', 'electronics', 'other'],
  medical_assistive: ['medical_assistive', 'accessories', 'other'],
  other: Object.values(ITEM_CATEGORIES),
};

export const MATCHING_CONFIG = {
  weights: {
    visual: 0.24,
    semantic: 0.34,
    spatial: 0.16,
    temporal: 0.12,
    distinctive: 0.14,
  },
  thresholds: {
    strongMatch: 76,
    possibleMatch: 46,
    weakMatch: 32,
    shortlistMin: 25,
    persistMin: 34,
    maxShortlist: 5,
    majorConflictCap: 68,
    majorConflictFloor: 40,
  },
  penalties: {
    disqualifying: 30,
    major: 16,
    minor: 6,
    geminiMajorAdjustment: 18,
  },
} as const;

export interface DeterministicPairScore {
  visualScore: number;
  semanticScore: number;
  spatialScore: number;
  temporalScore: number;
  distinctiveScore: number;
  overallScore: number;
  coverageScore: number;
  confidenceLevel: MatchConfidenceLevel | 'no_match';
  supportingSignals: string[];
  contradictions: ContradictionFlag[];
  missingEvidenceNotes: string[];
  explainableSummary: string;
}

export function deterministicScorePair(
  lost: MatchingProfileRecord,
  found: MatchingProfileRecord,
): DeterministicPairScore {
  const lostTokens = tokenizeNormalized(
    `${lost.itemName} ${lost.brand} ${lost.model} ${lost.extractedSummary} ${lost.visibleFeatures.join(' ')}`,
  );
  const foundTokens = tokenizeNormalized(
    `${found.itemName} ${found.brand} ${found.model} ${found.extractedSummary} ${found.visibleFeatures.join(' ')}`,
  );

  const tokenOverlap = jaccardSimilarity(lostTokens, foundTokens);
  const catExact = lost.canonicalCategory === found.canonicalCategory;
  const catCompatible = COMPATIBLE_CATEGORIES[lost.canonicalCategory]?.includes(
    found.canonicalCategory,
  );

  let semanticScore = Math.round(
    tokenOverlap * 75 + (catExact ? 28 : catCompatible ? 14 : 0),
  );
  const lostBrand = lost.brand.toLowerCase();
  const foundBrand = found.brand.toLowerCase();
  const contradictions: ContradictionFlag[] = [];
  const supportingSignals: string[] = [];

  if (lostBrand !== 'unknown' && foundBrand !== 'unknown') {
    if (lostBrand === foundBrand) {
      semanticScore = Math.min(100, semanticScore + 25);
      supportingSignals.push(`Matching brand (${lost.brand})`);
    } else {
      semanticScore = Math.max(10, semanticScore - 35);
      contradictions.push({
        id: 'det_brand',
        dimension: 'semantic',
        severity: 'major',
        summary: `Brand mismatch: ${lost.brand} vs ${found.brand}`,
        lostEvidence: lost.brand,
        foundEvidence: found.brand,
      });
    }
  } else if (catExact) {
    supportingSignals.push('Same item category');
  }

  const lostColors = lost.primaryColors.map(normalizeColor);
  const foundColors = found.primaryColors.map(normalizeColor);
  const colorMatches = lostColors.filter((c) => foundColors.includes(c));
  let visualScore = 45;
  if (lostColors.length > 0 && foundColors.length > 0) {
    if (colorMatches.length > 0) {
      visualScore = 82;
      supportingSignals.push(`Matching color (${colorMatches.join(', ')})`);
    } else {
      visualScore = 22;
      contradictions.push({
        id: 'det_color',
        dimension: 'visual',
        severity: 'major',
        summary: `Color difference: ${lostColors.join('/')} vs ${foundColors.join('/')}`,
        lostEvidence: lostColors.join(', '),
        foundEvidence: foundColors.join(', '),
      });
    }
  }

  const matOverlap = jaccardSimilarity(
    lost.materials.map((m) => m.toLowerCase()),
    found.materials.map((m) => m.toLowerCase()),
  );
  if (matOverlap > 0) {
    visualScore = Math.min(100, visualScore + Math.round(matOverlap * 18));
  }

  let spatialScore = 40;
  if (lost.campusZone === found.campusZone && lost.campusZone !== 'Other') {
    spatialScore = 88;
    supportingSignals.push(`Same campus area (${lost.campusZone})`);
  } else if (
    lost.venueLabel.toLowerCase().includes(found.venueLabel.toLowerCase()) ||
    found.venueLabel.toLowerCase().includes(lost.venueLabel.toLowerCase())
  ) {
    spatialScore = 84;
    supportingSignals.push(`Nearby location (${found.venueLabel})`);
  }

  let temporalScore = 60;
  const lostMs = Date.parse(lost.occurredAt);
  const foundMs = Date.parse(found.occurredAt);
  if (!Number.isNaN(lostMs) && !Number.isNaN(foundMs)) {
    const diffHours = (foundMs - lostMs) / (1000 * 60 * 60);
    if (diffHours >= -2 && diffHours <= 48) {
      temporalScore = 92;
      supportingSignals.push('Reported within plausible timeframe');
    } else if (diffHours > 48 && diffHours <= 24 * 14) {
      temporalScore = 76;
      supportingSignals.push('Timeline plausible across days');
    } else if (diffHours < -48) {
      temporalScore = 20;
      contradictions.push({
        id: 'det_time',
        dimension: 'temporal',
        severity: 'major',
        summary:
          'Found report timestamp is more than 2 days before lost timestamp',
        lostEvidence: lost.occurredAt.slice(0, 10),
        foundEvidence: found.occurredAt.slice(0, 10),
      });
    } else {
      temporalScore = 48;
    }
  }

  const featTokensLost = tokenizeNormalized(lost.visibleFeatures.join(' '));
  const featTokensFound = tokenizeNormalized(found.visibleFeatures.join(' '));
  const featOverlap = jaccardSimilarity(featTokensLost, featTokensFound);
  const distinctiveScore = Math.min(
    100,
    Math.round(40 + featOverlap * 55 + tokenOverlap * 20),
  );
  if (featOverlap > 0.25) {
    supportingSignals.push('Shared physical marks or accessories');
  }

  const missingEvidenceNotes: string[] = [];
  if (lost.zeroPhotoMode || found.zeroPhotoMode) {
    missingEvidenceNotes.push(
      'One or both reports do not include a photograph; comparison relies on described traits.',
    );
  }

  const rawOverall = Math.round(
    visualScore * MATCHING_CONFIG.weights.visual +
      semanticScore * MATCHING_CONFIG.weights.semantic +
      spatialScore * MATCHING_CONFIG.weights.spatial +
      temporalScore * MATCHING_CONFIG.weights.temporal +
      distinctiveScore * MATCHING_CONFIG.weights.distinctive,
  );
  const penalty = contradictions.reduce(
    (sum, c) =>
      sum +
      (c.severity === 'disqualifying'
        ? MATCHING_CONFIG.penalties.disqualifying
        : c.severity === 'major'
          ? MATCHING_CONFIG.penalties.major
          : MATCHING_CONFIG.penalties.minor),
    0,
  );
  const overallScore = Math.max(0, Math.min(100, rawOverall - penalty));

  let coverageScore = 45;
  if (lost.hasPhoto) coverageScore += 15;
  if (found.hasPhoto) coverageScore += 15;
  if (lostBrand !== 'unknown' || foundBrand !== 'unknown') coverageScore += 10;
  if (lostColors.length > 0 && foundColors.length > 0) coverageScore += 15;
  coverageScore = Math.min(100, coverageScore);

  const hasMajorConflict = contradictions.some(
    (c) => c.severity === 'major' || c.severity === 'disqualifying',
  );
  const confidenceLevel: MatchConfidenceLevel | 'no_match' =
    overallScore >= MATCHING_CONFIG.thresholds.strongMatch && !hasMajorConflict
      ? 'strong_match'
      : overallScore >= MATCHING_CONFIG.thresholds.possibleMatch
        ? 'possible_match'
        : overallScore >= MATCHING_CONFIG.thresholds.weakMatch
          ? 'weak_match'
          : 'no_match';

  const explainableSummary =
    supportingSignals.length > 0
      ? `${supportingSignals.slice(0, 3).join('. ')}.${contradictions.length > 0 ? ` Note: ${contradictions[0].summary}.` : ''}`
      : 'Item category and campus context suggest a potential match for review.';

  return {
    visualScore: Math.max(0, Math.min(100, visualScore)),
    semanticScore: Math.max(0, Math.min(100, semanticScore)),
    spatialScore: Math.max(0, Math.min(100, spatialScore)),
    temporalScore: Math.max(0, Math.min(100, temporalScore)),
    distinctiveScore: Math.max(0, Math.min(100, distinctiveScore)),
    overallScore,
    coverageScore,
    confidenceLevel,
    supportingSignals: supportingSignals.slice(0, 5),
    contradictions,
    missingEvidenceNotes,
    explainableSummary,
  };
}

export interface RankedCandidatePair {
  candidate: MatchingProfileRecord;
  deterministic: DeterministicPairScore;
}

export class MatchingAgent {
  private readonly persistence: FirestorePersistenceService;

  constructor(persistence: FirestorePersistenceService) {
    this.persistence = persistence;
  }

  public async findShortlistedCandidates(
    report: Report,
    profile: MatchingProfileRecord,
    idToken: string,
  ): Promise<{
    totalCompatible: number;
    shortlisted: RankedCandidatePair[];
  }> {
    const oppositeType = report.type === 'lost' ? 'found' : 'lost';
    const categories = COMPATIBLE_CATEGORIES[profile.canonicalCategory];
    const rawCandidates =
      await this.persistence.listActiveOppositeMatchingProfiles(
        oppositeType,
        report.reporterUid,
        idToken,
        categories,
      );

    const compatible = rawCandidates.filter((cand) =>
      categories.includes(
        cand.canonicalCategory,
      ),
    );

    const activeUnclaimed: MatchingProfileRecord[] = [];
    for (const cand of compatible) {
      // Skip closed/reunited statuses defensively
      if (cand.reportStatus === 'closed' || cand.reportStatus === 'reunited') {
        continue;
      }
      if (cand.reportType === 'found') {
        const lock = await this.persistence
          .getFoundClaimLock(cand.reportId, idToken)
          .catch(() => null);
        if (lock) continue;
      }
      activeUnclaimed.push(cand);
    }

    const shortlisted = activeUnclaimed
      .map((cand) => {
        const lostP = report.type === 'lost' ? profile : cand;
        const foundP = report.type === 'found' ? profile : cand;
        return {
          candidate: cand,
          deterministic: deterministicScorePair(lostP, foundP),
        };
      })
      .filter((item) => item.deterministic.overallScore >= MATCHING_CONFIG.thresholds.shortlistMin)
      .sort(
        (a, b) => b.deterministic.overallScore - a.deterministic.overallScore,
      )
      .slice(0, MATCHING_CONFIG.thresholds.maxShortlist);

    return {
      totalCompatible: activeUnclaimed.length,
      shortlisted,
    };
  }
}
