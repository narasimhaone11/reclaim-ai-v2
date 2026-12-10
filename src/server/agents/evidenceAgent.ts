import {
  CAMPUS_ZONES,
  type CampusZone,
} from '../../shared/constants/domain.ts';
import type {
  MatchingProfileRecord,
  MediaAnalysisResult,
  Report,
  VerificationQuestion,
} from '../../shared/types/domain.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import type { AuthenticatedActor } from '../services/contracts.ts';
import {
  getGeminiModel,
  type GeminiImageInput,
  type GeminiInvestigationService,
} from '../services/geminiService.ts';
import { sealVerificationPayload, sha256Hex } from '../services/sealedVerification.ts';

export const SYNONYM_CANONICAL_MAP: Record<string, string> = {
  earphones: 'earbuds',
  earphone: 'earbuds',
  airpods: 'earbuds',
  buds: 'earbuds',
  headphones: 'headphones',
  headset: 'headphones',
  wristwatch: 'watch',
  timepiece: 'watch',
  spectacles: 'glasses',
  eyeglasses: 'glasses',
  specs: 'glasses',
  sunglasses: 'glasses',
  rucksack: 'backpack',
  bagpack: 'backpack',
  knapsack: 'backpack',
  satchel: 'bag',
  purse: 'wallet',
  billfold: 'wallet',
  cardholder: 'wallet',
  cellphone: 'phone',
  smartphone: 'phone',
  mobile: 'phone',
  iphone: 'phone',
  keychain: 'keys',
  keyring: 'keys',
  fob: 'keys',
  flask: 'bottle',
  tumbler: 'bottle',
  thermos: 'bottle',
  notebook: 'laptop',
  macbook: 'laptop',
  pendrive: 'usb',
  flashdrive: 'usb',
  idcard: 'id',
  badge: 'id',
  smartcard: 'id',
};

export const COLOR_WORDS = [
  'black',
  'white',
  'silver',
  'grey',
  'gray',
  'gold',
  'blue',
  'navy',
  'red',
  'crimson',
  'green',
  'olive',
  'brown',
  'tan',
  'beige',
  'pink',
  'purple',
  'orange',
  'yellow',
  'transparent',
  'clear',
];

export const KNOWN_BRANDS = [
  'apple',
  'samsung',
  'sony',
  'bose',
  'jbl',
  'casio',
  'timex',
  'fossil',
  'seiko',
  'titan',
  'rolex',
  'dell',
  'hp',
  'lenovo',
  'asus',
  'acer',
  'anker',
  'logitech',
  'oneplus',
  'xiaomi',
  'realme',
  'nike',
  'adidas',
  'puma',
  'jansport',
  'herschel',
  'wildcraft',
  'hydroflask',
  'yeti',
  'rayban',
  'boat',
  'nothing',
];

export function tokenizeNormalized(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .map((w) => SYNONYM_CANONICAL_MAP[w] ?? w);
}

export function normalizeColor(c: string): string {
  const lower = c.trim().toLowerCase();
  if (lower === 'gray') return 'grey';
  if (lower === 'navy' || lower === 'cyan') return 'blue';
  return lower;
}

export function jaccardSimilarity(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function inferDeterministicAttributes(report: Report): {
  brand: string;
  model: string;
  primaryColors: string[];
  materials: string[];
  shapeAndSize: string;
  physicalCondition: string;
  visibleFeatures: string[];
} {
  const combined = `${report.title} ${report.description}`.toLowerCase();
  const tokens = tokenizeNormalized(combined);
  const attrs = report.structuredAttributes;

  let brand = attrs?.brand?.trim() || 'unknown';
  if (brand === 'unknown') {
    const matchedBrand = KNOWN_BRANDS.find((b) => tokens.includes(b));
    if (matchedBrand) {
      brand = matchedBrand.charAt(0).toUpperCase() + matchedBrand.slice(1);
    }
  }

  const detectedColors = new Set<string>(
    (attrs?.primaryColors ?? []).map(normalizeColor).filter(Boolean),
  );
  for (const color of COLOR_WORDS) {
    if (tokens.includes(color)) {
      detectedColors.add(normalizeColor(color));
    }
  }

  const materials = (attrs?.materials ?? []).filter(Boolean);
  for (const m of [
    'metal',
    'steel',
    'stainless',
    'leather',
    'plastic',
    'silicone',
    'fabric',
    'canvas',
    'glass',
    'rubber',
  ]) {
    if (tokens.includes(m) && !materials.includes(m)) {
      materials.push(m);
    }
  }

  const visibleFeatures = [...(attrs?.distinctiveFeatures ?? [])];
  for (const cue of [
    'scratch',
    'scratched',
    'crack',
    'cracked',
    'sticker',
    'dent',
    'engraving',
    'engraved',
    'strap',
    'case',
    'charm',
    'keychain',
    'flip-top',
    'screw-cap',
    'spout',
    'zipper',
    'sleeve',
    'patch',
    'logo',
    'initials',
    'pouch',
    'bottle',
    'cap',
    'lid',
  ]) {
    if (
      combined.includes(cue) &&
      !visibleFeatures.some((f) => f.toLowerCase().includes(cue))
    ) {
      visibleFeatures.push(cue);
    }
  }

  return {
    brand,
    model: attrs?.model?.trim() || 'unknown',
    primaryColors: Array.from(detectedColors).slice(0, 5),
    materials: materials.slice(0, 5),
    shapeAndSize: attrs?.shapeAndSize?.trim() || 'standard',
    physicalCondition: attrs?.physicalCondition?.trim() || 'good',
    visibleFeatures: visibleFeatures.slice(0, 10),
  };
}

export function safeCampusZone(zone: CampusZone | undefined): CampusZone {
  if (zone && CAMPUS_ZONES.includes(zone)) {
    return zone;
  }
  return 'Other';
}

export interface EvidenceExtractionOutcome {
  profile: MatchingProfileRecord;
  ownImages: GeminiImageInput[];
  usedGeminiForExtraction: boolean;
  missingSignals: string[];
  evidenceCoverage: number;
}

export class EvidenceAgent {
  private readonly persistence: FirestorePersistenceService;
  private readonly gemini: GeminiInvestigationService;

  constructor(
    persistence: FirestorePersistenceService,
    gemini: GeminiInvestigationService,
  ) {
    this.persistence = persistence;
    this.gemini = gemini;
  }

  public async analyzeReport(
    report: Report,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<EvidenceExtractionOutcome> {
    const ownImages: GeminiImageInput[] = [];
    const photoAnalyses: MediaAnalysisResult[] = [];
    const uncachedIndices: number[] = [];

    for (let i = 0; i < report.privateMediaIds.slice(0, 3).length; i++) {
      const mediaId = report.privateMediaIds[i];
      const media = await this.persistence
        .getPrivateMediaById(mediaId, idToken)
        .catch(() => null);
      if (media) {
        ownImages.push({
          mimeType: media.mimeType,
          base64Data: media.base64Data,
        });
        const cached = await this.persistence
          .getMediaAnalysisById(mediaId, idToken)
          .catch(() => null);
        if (cached) {
          photoAnalyses.push(cached);
        } else {
          uncachedIndices.push(ownImages.length - 1);
        }
      }
    }

    // Only call Gemini image analysis when uncached photos exist
    if (
      uncachedIndices.length > 0 &&
      this.gemini.isConfigured()
    ) {
      try {
        const extracted = await this.gemini.analyzeItemPhotos(
          ownImages,
          `${report.title}. ${report.description}`,
        );
        const targetMediaId = report.privateMediaIds[uncachedIndices[0]];
        const targetImg = ownImages[uncachedIndices[0]];
        if (targetMediaId && targetImg) {
          const savedAnalysis = await this.persistence.upsertMediaAnalysis(
            actor.uid,
            {
              mediaId: targetMediaId,
              imageHash: sha256Hex(targetImg.base64Data),
              modelUsed: getGeminiModel(),
              ...extracted,
            },
            idToken,
          );
          photoAnalyses.push(savedAnalysis);
        }
      } catch {
        // Non-fatal fallback to deterministic / text extraction
      }
    }

    const det = inferDeterministicAttributes(report);
    let itemName = report.title;
    let canonicalCategory = report.categoryHint;
    let brand = det.brand;
    let model = det.model;
    let primaryColors = det.primaryColors;
    let materials = det.materials;
    let shapeAndSize = det.shapeAndSize;
    let physicalCondition = det.physicalCondition;
    let visibleFeatures = det.visibleFeatures;
    let unknownAttributes: string[] = [];
    let extractedSummary = `${report.title}. ${report.description}`.slice(0, 1400);
    let usedGeminiForExtraction = photoAnalyses.length > 0;

    if (photoAnalyses.length > 0) {
      const primary = photoAnalyses[0];
      if (brand === 'unknown' && primary.brand !== 'unknown') {
        brand = primary.brand;
      }
      if (model === 'unknown' && primary.model !== 'unknown') {
        model = primary.model;
      }
      primaryColors = Array.from(
        new Set([...primaryColors, ...primary.primaryColors.map(normalizeColor)]),
      ).slice(0, 5);
      materials = Array.from(
        new Set([...materials, ...primary.materials]),
      ).slice(0, 5);
      visibleFeatures = Array.from(
        new Set([...visibleFeatures, ...primary.distinctiveMarks]),
      ).slice(0, 10);
      unknownAttributes = primary.unknownAttributes;
      extractedSummary = `${report.title}. ${primary.structuredDescription} ${report.description}`.slice(
        0,
        1400,
      );
    } else if (this.gemini.isConfigured()) {
      try {
        const semantic = await this.gemini.extractReportSemanticProfile({
          type: report.type,
          title: report.title,
          description: report.description,
          categoryHint: report.categoryHint,
          structuredAttributes: report.structuredAttributes,
        });
        usedGeminiForExtraction = true;
        itemName = semantic.itemName || report.title;
        canonicalCategory = semantic.canonicalCategory || report.categoryHint;
        if (brand === 'unknown' && semantic.brand !== 'unknown') {
          brand = semantic.brand;
        }
        if (model === 'unknown' && semantic.model !== 'unknown') {
          model = semantic.model;
        }
        primaryColors = Array.from(
          new Set([...primaryColors, ...semantic.primaryColors.map(normalizeColor)]),
        ).slice(0, 5);
        materials = Array.from(
          new Set([...materials, ...semantic.materials]),
        ).slice(0, 5);
        shapeAndSize = semantic.shapeAndSize || shapeAndSize;
        physicalCondition = semantic.physicalCondition || physicalCondition;
        visibleFeatures = Array.from(
          new Set([...visibleFeatures, ...semantic.distinctiveMarks]),
        ).slice(0, 10);
        unknownAttributes = semantic.unknownAttributes;
        extractedSummary = semantic.structuredDescription.slice(0, 1400);
      } catch {
        // Fallback to deterministic extraction cleanly
      }
    }

    const profile = await this.persistence.upsertMatchingProfile(
      {
        reportId: report.id,
        reportType: report.type,
        reporterUid: report.reporterUid,
        reportStatus: report.status,
        itemName,
        canonicalCategory,
        brand,
        model,
        primaryColors,
        materials,
        shapeAndSize,
        physicalCondition,
        visibleFeatures,
        extractedSummary,
        zeroPhotoMode: report.zeroPhotoReport && ownImages.length === 0,
        hasPhoto: !report.zeroPhotoReport || ownImages.length > 0,
        campusZone: safeCampusZone(report.location.campusZone),
        venueLabel: report.location.venueLabel,
        occurredAt: report.occurredAt,
        ...(report.storageLocation
          ? { storageLocation: report.storageLocation }
          : {}),
      },
      idToken,
    );

    if (report.type === 'found') {
      await this.ensureSealedVerificationChallenge(
        report,
        profile,
        actor,
        idToken,
      );
    }

    const missingSignals: string[] = [...unknownAttributes];
    if (brand === 'unknown' && !missingSignals.includes('brand')) {
      missingSignals.push('brand');
    }
    if (primaryColors.length === 0 && !missingSignals.includes('color')) {
      missingSignals.push('color');
    }
    if (visibleFeatures.length === 0 && !missingSignals.includes('distinctive_marks')) {
      missingSignals.push('distinctive_marks');
    }
    if (profile.zeroPhotoMode && !missingSignals.includes('photo')) {
      missingSignals.push('photo');
    }

    let evidenceCoverage = 40;
    if (profile.hasPhoto) evidenceCoverage += 25;
    if (brand !== 'unknown') evidenceCoverage += 12;
    if (primaryColors.length > 0) evidenceCoverage += 10;
    if (visibleFeatures.length > 0) evidenceCoverage += 13;

    return {
      profile,
      ownImages,
      usedGeminiForExtraction,
      missingSignals: Array.from(new Set(missingSignals)).slice(0, 8),
      evidenceCoverage: Math.min(100, evidenceCoverage),
    };
  }

  public async ensureSealedVerificationChallenge(
    report: Report,
    profile: MatchingProfileRecord,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<void> {
    const evidenceDocs = await this.persistence.listPrivateEvidenceForReport(
      report.id,
      actor,
      idToken,
    );
    const clues = evidenceDocs
      .flatMap((ev) =>
        ev.cluePrompts.map((promptHint, idx) => ({
          promptHint,
          secretDetail: ev.clueSecrets[idx] ?? '',
        })),
      )
      .filter((c) => c.secretDetail.trim().length > 0);

    const UNSAFE_QUESTION_REGEX = /\b(pin|password|passcode|cvv|ssn|social security|full card number|bank account)\b/i;

    let questions: VerificationQuestion[] = [];
    let expectedSummary = '';

    if (clues.length > 0 && this.gemini.isConfigured()) {
      try {
        const generated = await this.gemini.generateVerificationChallenge({
          title: profile.itemName,
          category: profile.canonicalCategory,
          clues,
          visibleFeatures: profile.visibleFeatures,
          priorDisclosedFacts: [report.title, ...profile.visibleFeatures.slice(0, 3)],
        });
        questions = generated.questions.filter(
          (q) => !UNSAFE_QUESTION_REGEX.test(q.prompt),
        );
        expectedSummary = generated.expectedSummary;
      } catch {
        // Fallback below
      }
    }

    if (questions.length === 0) {
      if (clues.length > 0) {
        questions = clues.slice(0, 3).map((clue, idx) => ({
          questionId: `q_${idx + 1}`,
          prompt: clue.promptHint.trim().endsWith('?')
            ? clue.promptHint.trim()
            : `Can you describe the private identifying detail (${clue.promptHint.trim()})?`,
          targetAspect:
            clue.promptHint.trim().slice(0, 60) || 'confidential detail',
        }));
        expectedSummary = clues
          .map((c, idx) => `Q${idx + 1} (${c.promptHint}): ${c.secretDetail}`)
          .join('; ');
      } else {
        // No confidential clues were recorded by the finder — do NOT fabricate clues.
        // Ask one open non-leading ownership question and route answers cleanly to human review.
        questions = [
          {
            questionId: 'q_1',
            prompt:
              'Describe any specific personal mark, contents, or context that helps confirm this item belongs to you.',
            targetAspect: 'supporting ownership context',
          },
        ];
        expectedSummary = '';
      }
    }

    const sealedAnswerBlob = sealVerificationPayload({
      reportId: report.id,
      clues,
      expectedSummary,
    });

    await this.persistence.upsertVerificationChallengeRecord(
      {
        reportId: report.id,
        ownerUid: report.reporterUid,
        questionIds: questions.map((q) => q.questionId),
        questionPrompts: questions.map((q) => q.prompt),
        targetAspects: questions.map((q) => q.targetAspect),
        sealedAnswerBlob,
      },
      idToken,
    );
  }
}
