import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inferDeterministicAttributes } from '../src/server/agents/evidenceAgent.ts';
import { InvestigationAgent } from '../src/server/agents/investigationAgent.ts';
import {
  deterministicScorePair,
  MATCHING_CONFIG,
} from '../src/server/agents/matchingAgent.ts';
import type { FirestorePersistenceService } from '../src/server/repositories/firestorePersistence.ts';
import type { GeminiInvestigationService } from '../src/server/services/geminiService.ts';
import type {
  CampusZone,
  ItemCategory,
} from '../src/shared/constants/domain.ts';
import type {
  MatchingProfileRecord,
  Report,
} from '../src/shared/types/domain.ts';

function makeProfile(
  overrides: Partial<MatchingProfileRecord> & {
    reportId: string;
    reportType: 'lost' | 'found';
    itemName: string;
    canonicalCategory: ItemCategory;
    extractedSummary: string;
  },
): MatchingProfileRecord {
  const now = '2026-12-09T10:00:00.000Z';
  return {
    id: `prof_${overrides.reportId}`,
    reporterUid: overrides.reportType === 'lost' ? 'owner_eval' : 'finder_eval',
    reportStatus: 'open',
    brand: 'unknown',
    model: 'unknown',
    primaryColors: [],
    materials: [],
    shapeAndSize: 'standard',
    physicalCondition: 'good',
    visibleFeatures: [],
    zeroPhotoMode: true,
    hasPhoto: false,
    campusZone: 'Library' as CampusZone,
    venueLabel: 'Main Library 2nd Floor',
    occurredAt: '2026-12-09T09:00:00.000Z',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

interface LabeledPairCase {
  id: string;
  label: 'positive' | 'negative';
  tag: 'strong_photo' | 'zero_photo' | 'synonym' | 'contradiction_negative' | 'incomplete';
  lost: MatchingProfileRecord;
  found: MatchingProfileRecord;
  expectMajorContradiction?: boolean;
}

const EVALUATION_DATASET: LabeledPairCase[] = [
  {
    id: 'pos-1-airpods-photo',
    label: 'positive',
    tag: 'strong_photo',
    lost: makeProfile({
      reportId: 'rep_l1',
      reportType: 'lost',
      itemName: 'Apple AirPods Pro 2 charging case',
      canonicalCategory: 'electronics',
      brand: 'Apple',
      model: 'AirPods Pro 2',
      primaryColors: ['white'],
      materials: ['plastic', 'silicone'],
      visibleFeatures: ['mint silicone sleeve', 'carabiner clip', 'small scuff'],
      zeroPhotoMode: false,
      hasPhoto: true,
      campusZone: 'Library',
      venueLabel: 'Main Library Quiet Zone',
      occurredAt: '2026-12-09T08:00:00.000Z',
      extractedSummary: 'White Apple AirPods Pro 2 in mint silicone sleeve with carabiner clip.',
    }),
    found: makeProfile({
      reportId: 'rep_f1',
      reportType: 'found',
      itemName: 'Apple AirPods Pro white case',
      canonicalCategory: 'electronics',
      brand: 'Apple',
      model: 'AirPods Pro 2',
      primaryColors: ['white'],
      materials: ['plastic', 'silicone'],
      visibleFeatures: ['mint silicone sleeve', 'carabiner clip', 'scuff on corner'],
      zeroPhotoMode: false,
      hasPhoto: true,
      campusZone: 'Library',
      venueLabel: 'Main Library Quiet Zone',
      occurredAt: '2026-12-09T10:30:00.000Z',
      extractedSummary: 'Found white Apple AirPods Pro case in mint silicone sleeve with carabiner.',
    }),
  },
  {
    id: 'pos-2-zero-photo-bottle',
    label: 'positive',
    tag: 'zero_photo',
    lost: makeProfile({
      reportId: 'rep_l2',
      reportType: 'lost',
      itemName: 'HydroFlask insulated steel water bottle',
      canonicalCategory: 'accessories',
      brand: 'HydroFlask',
      primaryColors: ['navy'],
      materials: ['steel', 'metal'],
      visibleFeatures: ['dent near base', 'black flip-top lid'],
      zeroPhotoMode: true,
      hasPhoto: false,
      campusZone: 'Cafeteria',
      venueLabel: 'Central Dining Hall',
      occurredAt: '2026-12-08T13:00:00.000Z',
      extractedSummary: 'Lost blue HydroFlask stainless water bottle with dent near base and flip-top lid.',
    }),
    found: makeProfile({
      reportId: 'rep_f2',
      reportType: 'found',
      itemName: 'HydroFlask blue flask with black cap',
      canonicalCategory: 'accessories',
      brand: 'HydroFlask',
      primaryColors: ['blue'],
      materials: ['steel'],
      visibleFeatures: ['dent near base', 'flip-top lid'],
      zeroPhotoMode: false,
      hasPhoto: true,
      campusZone: 'Cafeteria',
      venueLabel: 'Central Dining Hall Patio',
      occurredAt: '2026-12-08T15:15:00.000Z',
      extractedSummary: 'Blue HydroFlask flask with black flip-top lid and minor dent near bottom.',
    }),
  },
  {
    id: 'pos-3-synonym-earphones-earbuds',
    label: 'positive',
    tag: 'synonym',
    lost: makeProfile({
      reportId: 'rep_l3',
      reportType: 'lost',
      itemName: 'JBL wireless earphones in grey pouch',
      canonicalCategory: 'electronics',
      brand: 'JBL',
      primaryColors: ['grey'],
      visibleFeatures: ['red lanyard', 'zipper pouch'],
      zeroPhotoMode: true,
      hasPhoto: false,
      campusZone: 'Academic Block',
      venueLabel: 'Engineering Block Room 204',
      occurredAt: '2026-12-09T09:15:00.000Z',
      extractedSummary: 'Lost JBL wireless earphones inside a gray zipper pouch with red lanyard.',
    }),
    found: makeProfile({
      reportId: 'rep_f3',
      reportType: 'found',
      itemName: 'JBL bluetooth earbuds case',
      canonicalCategory: 'electronics',
      brand: 'JBL',
      primaryColors: ['gray'],
      visibleFeatures: ['zipper pouch', 'red lanyard'],
      zeroPhotoMode: false,
      hasPhoto: true,
      campusZone: 'Academic Block',
      venueLabel: 'Engineering Block',
      occurredAt: '2026-12-09T11:00:00.000Z',
      extractedSummary: 'Found JBL earbuds inside grey zipper pouch with red lanyard.',
    }),
  },
  {
    id: 'pos-4-synonym-wristwatch-watch',
    label: 'positive',
    tag: 'synonym',
    lost: makeProfile({
      reportId: 'rep_l4',
      reportType: 'lost',
      itemName: 'Casio wristwatch silver metal strap',
      canonicalCategory: 'jewelry_watches',
      brand: 'Casio',
      primaryColors: ['silver'],
      materials: ['steel', 'metal'],
      visibleFeatures: ['scratch on clasp', 'digital face'],
      zeroPhotoMode: true,
      hasPhoto: false,
      campusZone: 'Sports Ground',
      venueLabel: 'Indoor Gym Locker',
      occurredAt: '2026-12-09T07:00:00.000Z',
      extractedSummary: 'Silver Casio wristwatch with metal strap and scratch on clasp.',
    }),
    found: makeProfile({
      reportId: 'rep_f4',
      reportType: 'found',
      itemName: 'Casio digital watch',
      canonicalCategory: 'jewelry_watches',
      brand: 'Casio',
      primaryColors: ['silver'],
      materials: ['metal'],
      visibleFeatures: ['scratch on clasp', 'digital face'],
      zeroPhotoMode: false,
      hasPhoto: true,
      campusZone: 'Sports Ground',
      venueLabel: 'Sports Complex Gym Bench',
      occurredAt: '2026-12-09T09:30:00.000Z',
      extractedSummary: 'Silver Casio digital watch with metal strap and small scratch near clasp.',
    }),
  },
  {
    id: 'pos-5-synonym-rucksack-backpack',
    label: 'positive',
    tag: 'synonym',
    lost: makeProfile({
      reportId: 'rep_l5',
      reportType: 'lost',
      itemName: 'Jansport black rucksack',
      canonicalCategory: 'bags_luggage',
      brand: 'Jansport',
      primaryColors: ['black'],
      materials: ['canvas'],
      visibleFeatures: ['space shuttle patch', 'brass zipper'],
      zeroPhotoMode: true,
      hasPhoto: false,
      campusZone: 'Auditorium',
      venueLabel: 'Student Union Lounge',
      occurredAt: '2026-12-07T16:00:00.000Z',
      extractedSummary: 'Black Jansport rucksack with space shuttle patch and brass zipper.',
    }),
    found: makeProfile({
      reportId: 'rep_f5',
      reportType: 'found',
      itemName: 'Jansport backpack canvas black',
      canonicalCategory: 'bags_luggage',
      brand: 'Jansport',
      primaryColors: ['black'],
      materials: ['canvas'],
      visibleFeatures: ['space shuttle patch', 'brass zipper'],
      zeroPhotoMode: false,
      hasPhoto: true,
      campusZone: 'Auditorium',
      venueLabel: 'Student Union Cafeteria',
      occurredAt: '2026-12-08T10:00:00.000Z',
      extractedSummary: 'Black canvas Jansport backpack with space patch on front pocket.',
    }),
  },
  {
    id: 'pos-6-incomplete-glasses',
    label: 'positive',
    tag: 'incomplete',
    lost: makeProfile({
      reportId: 'rep_l6',
      reportType: 'lost',
      itemName: 'Black eyeglasses in hard case',
      canonicalCategory: 'accessories',
      primaryColors: ['black'],
      visibleFeatures: [],
      zeroPhotoMode: true,
      hasPhoto: false,
      campusZone: 'Library',
      venueLabel: 'Library Study Desk',
      occurredAt: '2026-12-09T11:00:00.000Z',
      extractedSummary: 'Black spectacles inside a hard glasses case left on library desk.',
    }),
    found: makeProfile({
      reportId: 'rep_f6',
      reportType: 'found',
      itemName: 'Black reading glasses case',
      canonicalCategory: 'accessories',
      primaryColors: ['black'],
      visibleFeatures: [],
      zeroPhotoMode: false,
      hasPhoto: true,
      campusZone: 'Library',
      venueLabel: 'Main Library 2nd Floor',
      occurredAt: '2026-12-09T12:00:00.000Z',
      extractedSummary: 'Black eyeglasses in hard case found at library desk.',
    }),
  },
  {
    id: 'neg-1-brand-mismatch',
    label: 'negative',
    tag: 'contradiction_negative',
    expectMajorContradiction: true,
    lost: makeProfile({
      reportId: 'rep_nl1',
      reportType: 'lost',
      itemName: 'Apple AirPods Pro earbuds',
      canonicalCategory: 'electronics',
      brand: 'Apple',
      primaryColors: ['white'],
      visibleFeatures: ['matte case'],
      campusZone: 'Library',
      occurredAt: '2026-12-09T09:00:00.000Z',
      extractedSummary: 'White Apple AirPods Pro wireless earbuds.',
    }),
    found: makeProfile({
      reportId: 'rep_nf1',
      reportType: 'found',
      itemName: 'Sony LinkBuds black case',
      canonicalCategory: 'electronics',
      brand: 'Sony',
      primaryColors: ['black'],
      visibleFeatures: ['clip loop'],
      campusZone: 'Sports Ground',
      venueLabel: 'Track Field',
      occurredAt: '2026-12-09T10:00:00.000Z',
      extractedSummary: 'Black Sony wireless earbuds charging case.',
    }),
  },
  {
    id: 'neg-2-color-and-brand-conflict',
    label: 'negative',
    tag: 'contradiction_negative',
    expectMajorContradiction: true,
    lost: makeProfile({
      reportId: 'rep_nl2',
      reportType: 'lost',
      itemName: 'Red Nike backpack',
      canonicalCategory: 'bags_luggage',
      brand: 'Nike',
      primaryColors: ['red'],
      materials: ['fabric'],
      campusZone: 'Hostel',
      venueLabel: 'North Dorm Gate',
      occurredAt: '2026-12-09T08:00:00.000Z',
      extractedSummary: 'Red Nike fabric school backpack.',
    }),
    found: makeProfile({
      reportId: 'rep_nf2',
      reportType: 'found',
      itemName: 'Green Adidas duffle bag',
      canonicalCategory: 'bags_luggage',
      brand: 'Adidas',
      primaryColors: ['green'],
      materials: ['canvas'],
      campusZone: 'Parking',
      venueLabel: 'East Bus Stop',
      occurredAt: '2026-12-09T11:00:00.000Z',
      extractedSummary: 'Green Adidas duffle bag found near bus shelter.',
    }),
  },
  {
    id: 'neg-3-impossible-timeline-contradiction',
    label: 'negative',
    tag: 'contradiction_negative',
    expectMajorContradiction: true,
    lost: makeProfile({
      reportId: 'rep_nl3',
      reportType: 'lost',
      itemName: 'Samsung Galaxy Buds white',
      canonicalCategory: 'electronics',
      brand: 'Samsung',
      primaryColors: ['white'],
      campusZone: 'Library',
      occurredAt: '2026-12-10T10:00:00.000Z',
      extractedSummary: 'White Samsung Galaxy Buds charging case lost on Dec 10.',
    }),
    found: makeProfile({
      reportId: 'rep_nf3',
      reportType: 'found',
      itemName: 'Apple iPhone charger cable white',
      canonicalCategory: 'electronics',
      brand: 'Apple',
      primaryColors: ['white'],
      campusZone: 'Parking',
      venueLabel: 'West Gate',
      occurredAt: '2026-12-04T08:00:00.000Z',
      extractedSummary: 'Found white Apple charging cable 6 days before lost report.',
    }),
  },
  {
    id: 'neg-4-unrelated-category-items',
    label: 'negative',
    tag: 'contradiction_negative',
    expectMajorContradiction: true,
    lost: makeProfile({
      reportId: 'rep_nl4',
      reportType: 'lost',
      itemName: 'Dell laptop charger 65W black',
      canonicalCategory: 'electronics',
      brand: 'Dell',
      primaryColors: ['black'],
      campusZone: 'Academic Block',
      occurredAt: '2026-12-09T09:00:00.000Z',
      extractedSummary: 'Black Dell USB-C laptop power adapter.',
    }),
    found: makeProfile({
      reportId: 'rep_nf4',
      reportType: 'found',
      itemName: 'Brown leather bifold wallet Fossil',
      canonicalCategory: 'accessories',
      brand: 'Fossil',
      primaryColors: ['brown'],
      materials: ['leather'],
      campusZone: 'Cafeteria',
      venueLabel: 'Coffee Kiosk',
      occurredAt: '2026-12-09T12:00:00.000Z',
      extractedSummary: 'Brown leather Fossil wallet with brass snap.',
    }),
  },
];

describe('Phase 08 Matching Engine Evaluation Dataset & Calibration', () => {
  it('validates MATCHING_CONFIG weight sum and monotonic threshold ordering', () => {
    const w = MATCHING_CONFIG.weights;
    const sum = w.visual + w.semantic + w.spatial + w.temporal + w.distinctive;
    assert.ok(Math.abs(sum - 1) < 1e-6, `Expected weights to sum to 1.0, got ${sum}`);
    assert.ok(MATCHING_CONFIG.thresholds.strongMatch > MATCHING_CONFIG.thresholds.possibleMatch);
    assert.ok(MATCHING_CONFIG.thresholds.possibleMatch > MATCHING_CONFIG.thresholds.weakMatch);
    assert.ok(MATCHING_CONFIG.thresholds.persistMin >= MATCHING_CONFIG.thresholds.shortlistMin);
  });

  it('achieves >= 90% precision and 100% recall across labeled positives, zero-photo, synonyms, and negative contradictions', () => {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let contradictionDetectedCount = 0;
    let contradictionExpectedCount = 0;
    let zeroPhotoPositiveCount = 0;
    let zeroPhotoMatchedCount = 0;

    for (const pair of EVALUATION_DATASET) {
      const result = deterministicScorePair(pair.lost, pair.found);
      const predictedPositive =
        result.confidenceLevel !== 'no_match' &&
        result.overallScore >= MATCHING_CONFIG.thresholds.persistMin;

      if (pair.label === 'positive') {
        if (predictedPositive) tp += 1;
        else fn += 1;

        if (pair.tag === 'zero_photo' || pair.tag === 'synonym' || pair.tag === 'incomplete') {
          zeroPhotoPositiveCount += 1;
          if (predictedPositive) zeroPhotoMatchedCount += 1;
        }
      } else if (predictedPositive) {
        fp += 1;
      }

      if (pair.expectMajorContradiction) {
        contradictionExpectedCount += 1;
        if (
          result.contradictions.some(
            (c) => c.severity === 'major' || c.severity === 'disqualifying',
          )
        ) {
          contradictionDetectedCount += 1;
        }
      }
    }

    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const contradictionRate =
      contradictionExpectedCount > 0
        ? contradictionDetectedCount / contradictionExpectedCount
        : 0;
    const zeroPhotoPassRate =
      zeroPhotoPositiveCount > 0 ? zeroPhotoMatchedCount / zeroPhotoPositiveCount : 0;

    assert.equal(fn, 0, `Expected zero false negatives, missed ${fn} positive pair(s)`);
    assert.equal(fp, 0, `Expected zero false positives, flagged ${fp} negative pair(s)`);
    assert.ok(precision >= 0.9, `Precision below threshold: ${precision}`);
    assert.ok(recall >= 0.95, `Recall below threshold: ${recall}`);
    assert.equal(contradictionRate, 1, 'Expected 100% contradiction detection on conflict negatives');
    assert.equal(zeroPhotoPassRate, 1, 'Expected 100% pass rate on zero-photo/synonym/incomplete positives');
  });

  it('produces lower coverageScore and explicit missing-evidence note on incomplete vs photo-rich reports', () => {
    const completePair = EVALUATION_DATASET[0];
    const incompletePair = EVALUATION_DATASET.find((c) => c.tag === 'incomplete')!;

    const completeScore = deterministicScorePair(completePair.lost, completePair.found);
    const incompleteScore = deterministicScorePair(incompletePair.lost, incompletePair.found);

    assert.ok(
      completeScore.coverageScore > incompleteScore.coverageScore,
      `Expected complete (${completeScore.coverageScore}) > incomplete (${incompleteScore.coverageScore})`,
    );
    assert.ok(incompleteScore.missingEvidenceNotes.length > 0);
  });

  it('extracts deterministic synonyms and attributes cleanly from unstructured student descriptions', () => {
    const sampleReport: Report = {
      id: 'rep_det_eval',
      type: 'lost',
      reporterUid: 'user_1',
      status: 'open',
      title: 'Grey HydroFlask bottle',
      description: 'Left my stainless gray flask with a mountain sticker near the flip-top cap.',
      categoryHint: 'accessories',
      location: {
        campusZone: 'Library',
        venueLabel: 'Main Library Lobby',
        cityOrArea: 'North Campus',
      },
      occurredAt: '2026-12-09T10:00:00.000Z',
      privateMediaIds: [],
      zeroPhotoReport: true,
      hasConfidentialEvidence: false,
      createdAt: '2026-12-09T10:05:00.000Z',
      updatedAt: '2026-12-09T10:05:00.000Z',
    };

    const inferred = inferDeterministicAttributes(sampleReport);
    assert.equal(inferred.brand, 'Hydroflask');
    assert.ok(inferred.primaryColors.includes('grey'));
    assert.ok(inferred.materials.includes('stainless'));
    assert.ok(inferred.visibleFeatures.includes('sticker'));
  });

  it('triggers non-leaking clarification when multiple close-scoring candidates tie on bottle details', async () => {
    const agent = new InvestigationAgent(
      {} as FirestorePersistenceService,
      { isConfigured: () => false } as unknown as GeminiInvestigationService,
    );

    const triggerProfile = makeProfile({
      reportId: 'rep_ambig_lost',
      reportType: 'lost',
      itemName: 'Silver stainless steel bottle',
      canonicalCategory: 'accessories',
      primaryColors: ['silver'],
      materials: ['steel'],
      zeroPhotoMode: true,
      hasPhoto: false,
      extractedSummary: 'Silver steel water bottle lost in library.',
    });

    const candA = makeProfile({
      reportId: 'rep_ambig_f1',
      reportType: 'found',
      itemName: 'Silver metal water bottle',
      canonicalCategory: 'accessories',
      brand: 'Thermos',
      primaryColors: ['silver'],
      materials: ['steel'],
      visibleFeatures: ['unicorn sticker'],
      extractedSummary: 'Silver steel water bottle with unicorn sticker.',
    });
    const candB = makeProfile({
      reportId: 'rep_ambig_f2',
      reportType: 'found',
      itemName: 'Silver insulated tumbler',
      canonicalCategory: 'accessories',
      brand: 'Yeti',
      primaryColors: ['silver'],
      materials: ['steel'],
      visibleFeatures: ['matte cap'],
      extractedSummary: 'Silver tumbler bottle with matte black cap.',
    });

    const scoreA = deterministicScorePair(triggerProfile, candA);
    const scoreB = deterministicScorePair(triggerProfile, candB);

    const decision = await agent.assessAmbiguityAndDecide({
      report: {
        id: 'rep_ambig_lost',
        type: 'lost',
        reporterUid: 'owner_eval',
        status: 'open',
        title: 'Silver steel bottle',
        description: 'Lost my silver stainless water bottle in the main library.',
        categoryHint: 'accessories',
        location: {
          campusZone: 'Library',
          venueLabel: 'Main Library',
          cityOrArea: 'Central Campus',
        },
        occurredAt: '2026-12-09T09:00:00.000Z',
        privateMediaIds: [],
        zeroPhotoReport: true,
        hasConfidentialEvidence: false,
        createdAt: '2026-12-09T09:05:00.000Z',
        updatedAt: '2026-12-09T09:05:00.000Z',
      },
      profile: triggerProfile,
      evaluated: [
        {
          match: {
            id: 'mat_a',
            investigationId: 'job_1',
            lostReportId: 'rep_ambig_lost',
            foundReportId: candA.reportId,
            ownerUid: 'owner_eval',
            finderUid: 'finder_eval',
            status: 'candidate',
            confidenceLevel: 'possible_match',
            scores: {
              visual: scoreA.visualScore,
              semantic: scoreA.semanticScore,
              spatial: scoreA.spatialScore,
              temporal: scoreA.temporalScore,
              distinctive: scoreA.distinctiveScore,
              overall: scoreA.overallScore,
              coverageScore: scoreA.coverageScore,
            },
            contradictions: [],
            supportingSignals: scoreA.supportingSignals,
            missingEvidenceNotes: scoreA.missingEvidenceNotes,
            explainableSummary: scoreA.explainableSummary,
            lostSummary: {
              title: triggerProfile.itemName,
              venueLabel: triggerProfile.venueLabel,
              campusZone: triggerProfile.campusZone,
              occurredAt: triggerProfile.occurredAt,
              hasPhoto: false,
              categoryHint: triggerProfile.canonicalCategory,
            },
            foundSummary: {
              title: candA.itemName,
              venueLabel: candA.venueLabel,
              campusZone: candA.campusZone,
              occurredAt: candA.occurredAt,
              hasPhoto: true,
              categoryHint: candA.canonicalCategory,
            },
            createdAt: '2026-12-09T09:10:00.000Z',
            updatedAt: '2026-12-09T09:10:00.000Z',
          },
          lostProfile: triggerProfile,
          foundProfile: candA,
          scores: scoreA,
          usedGemini: false,
        },
        {
          match: {
            id: 'mat_b',
            investigationId: 'job_1',
            lostReportId: 'rep_ambig_lost',
            foundReportId: candB.reportId,
            ownerUid: 'owner_eval',
            finderUid: 'finder_eval',
            status: 'candidate',
            confidenceLevel: 'possible_match',
            scores: {
              visual: scoreB.visualScore,
              semantic: scoreB.semanticScore,
              spatial: scoreB.spatialScore,
              temporal: scoreB.temporalScore,
              distinctive: scoreB.distinctiveScore,
              overall: scoreB.overallScore,
              coverageScore: scoreB.coverageScore,
            },
            contradictions: [],
            supportingSignals: scoreB.supportingSignals,
            missingEvidenceNotes: scoreB.missingEvidenceNotes,
            explainableSummary: scoreB.explainableSummary,
            lostSummary: {
              title: triggerProfile.itemName,
              venueLabel: triggerProfile.venueLabel,
              campusZone: triggerProfile.campusZone,
              occurredAt: triggerProfile.occurredAt,
              hasPhoto: false,
              categoryHint: triggerProfile.canonicalCategory,
            },
            foundSummary: {
              title: candB.itemName,
              venueLabel: candB.venueLabel,
              campusZone: candB.campusZone,
              occurredAt: candB.occurredAt,
              hasPhoto: true,
              categoryHint: candB.canonicalCategory,
            },
            createdAt: '2026-12-09T09:10:00.000Z',
            updatedAt: '2026-12-09T09:10:00.000Z',
          },
          lostProfile: triggerProfile,
          foundProfile: candB,
          scores: scoreB,
          usedGemini: false,
        },
      ],
      existingClarification: null,
      missingSignals: ['brand', 'distinctive_marks'],
    });

    assert.equal(decision.isAmbiguous, true);
    assert.ok(decision.questions.length >= 1);
    const joined = decision.questions.join(' ').toLowerCase();
    assert.equal(joined.includes('unicorn'), false, 'Clarification leaked candidate secret sticker');
    assert.equal(joined.includes('thermos'), false, 'Clarification leaked candidate brand');
    assert.equal(joined.includes('yeti'), false, 'Clarification leaked candidate brand');
  });
});
