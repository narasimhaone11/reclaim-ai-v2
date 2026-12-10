import crypto from 'node:crypto';
import type {
  AgentName,
  CampusZone,
  CaseState,
  ClaimAssessmentOutcome,
  DomainEventType,
  HandoverStatus,
  InvestigationStatus,
  ItemCategory,
  MatchConfidenceLevel,
  MatchStatus,
  ReportStatus,
  ReportType,
  ReviewRecommendedAction,
  VerificationStatus,
} from '../../shared/constants/domain.ts';
import type {
  AgentActivityLog,
  ClarificationThread,
  ContradictionFlag,
  HandoverRecord,
  Investigation,
  MatchCandidate,
  MatchItemSummary,
  MatchingProfileRecord,
  MediaAnalysisResult,
  NotificationItem,
  NotificationNavigationTarget,
  Report,
  StructuredItemAttributes,
  UserProfile,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import type { UploadPrivateMediaInput } from '../../validation/media.schema.ts';
import type {
  CreateReportInput,
  UpdateReportInput,
} from '../../validation/report.schema.ts';
import { isAuthorizedForRecord } from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import type { AuthenticatedActor } from '../services/contracts.ts';
import { unsealRecoveryCode } from '../services/sealedVerification.ts';
import {
  encodeFirestoreValue,
  FirestoreRestError,
  firestoreUpdateTime,
  type FirestoreRestClient,
  type FirestoreRestWrite,
} from './firestoreRestClient.ts';

export interface StoredReportDocument {
  id: string;
  type: 'lost' | 'found';
  status: string;
  reporterUid: string;
  title: string;
  description: string;
  categoryHint: string;
  occurredAt: string;
  venueLabel: string;
  cityOrArea: string;
  campusZone?: CampusZone;
  storageLocation?: string;
  structuredAttributes?: StructuredItemAttributes;
  zeroPhotoReport: boolean;
  hasConfidentialEvidence: boolean;
  privateMediaCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredPrivateEvidenceDocument {
  id: string;
  reportId: string;
  ownerUid: string;
  cluePrompts: string[];
  clueSecrets: string[];
  privateMediaIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredPrivateMediaDocument {
  id: string;
  ownerUid: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  byteSize: number;
  base64Data: string;
  fileName: string;
  isSensitiveDocument: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMediaAnalysisDocument {
  id: string;
  mediaId: string;
  ownerUid: string;
  imageHash: string;
  modelUsed: string;
  itemName: string;
  canonicalCategory: ItemCategory;
  brand: string;
  model: string;
  primaryColors: string[];
  secondaryColors: string[];
  materials: string[];
  shapeAndSize: string;
  physicalCondition: string;
  distinctiveMarks: string[];
  structuredDescription: string;
  unknownAttributes: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredVerificationChallengeRecord {
  id: string;
  reportId: string;
  ownerUid: string;
  questionIds: string[];
  questionPrompts: string[];
  targetAspects: string[];
  sealedAnswerBlob: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredFoundClaimLock {
  id: string;
  foundReportId: string;
  matchId: string;
  claimId: string;
  recoveryId: string;
  approvedOwnerUid: string;
  finderUid: string;
  lockedByUid: string;
  createdAt: string;
}

interface StoredMatchDocument {
  id: string;
  jobId: string;
  lostReportId: string;
  foundReportId: string;
  ownerUid: string;
  finderUid: string;
  status: MatchStatus;
  confidenceLevel?: MatchConfidenceLevel;
  overallScore: number;
  coverageScore: number;
  visualScore?: number;
  semanticScore?: number;
  spatialScore?: number;
  temporalScore?: number;
  distinctiveScore?: number;
  supportingSignals?: string[];
  contradictionSummaries?: string[];
  missingEvidenceNotes?: string[];
  lostTitle?: string;
  foundTitle?: string;
  lostVenue?: string;
  foundVenue?: string;
  lostOccurredAt?: string;
  foundOccurredAt?: string;
  lostHasPhoto?: boolean;
  foundHasPhoto?: boolean;
  lostCategory?: ItemCategory;
  foundCategory?: ItemCategory;
  storageLocation?: string;
  explainableSummary: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredClaimDocument {
  id: string;
  matchId: string;
  lostReportId: string;
  foundReportId: string;
  claimantUid: string;
  responderUid: string;
  status: VerificationStatus;
  attemptCount: number;
  maxAttempts: number;
  currentStepIndex?: number;
  questionIds?: string[];
  questionPrompts?: string[];
  targetAspects?: string[];
  submittedQuestionIds?: string[];
  submittedAnswerTexts?: string[];
  submittedDontRemember?: string[];
  evidenceMediaIds?: string[];
  assessmentOutcome?: ClaimAssessmentOutcome;
  recommendedAction?: ReviewRecommendedAction;
  evaluationRationale?: string;
  reviewerNotes?: string;
  escalatedReason?: string;
  fraudFlags?: string[];
  cooldownUntil?: string;
  highValueReviewRequired?: boolean;
  confidenceScore?: number;
  requiresAdminApproval?: boolean;
  approvedByUid?: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredAgentJobDocument {
  id: string;
  triggerReportId: string;
  ownerUid: string;
  triggerReportType: ReportType;
  status: InvestigationStatus;
  caseState?: CaseState;
  eventType?: DomainEventType;
  idempotencyKey?: string;
  clarificationRound?: number;
  reportVersion?: string;
  candidatesEvaluated: number;
  topMatchScore?: number;
  attemptCount?: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredAgentEventDocument {
  id: string;
  jobId: string;
  reportId?: string;
  ownerUid: string;
  agent: AgentName;
  action: string;
  summary: string;
  outcome?: string;
  durationMs: number;
  createdAt: string;
}

interface StoredRecoveredItemDocument {
  id: string;
  reportId: string;
  reportType: ReportType;
  recoveryId: string;
  createdAt: string;
}

export interface StoredRecoveryDocument {
  id: string;
  matchId: string;
  claimId: string;
  ownerUid: string;
  finderUid: string;
  status: HandoverStatus;
  authorizationCodeHash?: string;
  sealedRecoveryCode?: string;
  authorizationExpiresAt?: string;
  codeIssuedAt?: string;
  codeVerifiedAt?: string;
  codeUsedAt?: string;
  codeAttempts?: number;
  codeLockedUntil?: string;
  revokedAt?: string;
  authorizedByUid?: string;
  confirmedByFinderAt?: string;
  confirmedByOwnerAt?: string;
  meetingLocation?: string;
  scheduledFor?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

function cleanStructuredAttributes(
  attrs: StructuredItemAttributes | undefined,
): StructuredItemAttributes | undefined {
  if (!attrs) return undefined;
  const cleaned: StructuredItemAttributes = {};
  if (attrs.brand?.trim()) cleaned.brand = attrs.brand.trim().slice(0, 80);
  if (attrs.model?.trim()) cleaned.model = attrs.model.trim().slice(0, 80);
  if (attrs.primaryColors?.length) {
    cleaned.primaryColors = attrs.primaryColors.map((s) => s.trim()).filter(Boolean).slice(0, 5);
  }
  if (attrs.secondaryColors?.length) {
    cleaned.secondaryColors = attrs.secondaryColors.map((s) => s.trim()).filter(Boolean).slice(0, 5);
  }
  if (attrs.materials?.length) {
    cleaned.materials = attrs.materials.map((s) => s.trim()).filter(Boolean).slice(0, 5);
  }
  if (attrs.shapeAndSize?.trim()) {
    cleaned.shapeAndSize = attrs.shapeAndSize.trim().slice(0, 140);
  }
  if (attrs.physicalCondition?.trim()) {
    cleaned.physicalCondition = attrs.physicalCondition.trim().slice(0, 140);
  }
  if (attrs.distinctiveFeatures?.length) {
    cleaned.distinctiveFeatures = attrs.distinctiveFeatures
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export function mapStoredReportToDomain(
  doc: StoredReportDocument,
  privateMediaIds: string[] = [],
  effectiveStatus?: ReportStatus,
): Report {
  return {
    id: doc.id,
    type: doc.type,
    status: effectiveStatus ?? (doc.status as Report['status']),
    reporterUid: doc.reporterUid,
    title: doc.title,
    description: doc.description,
    categoryHint: doc.categoryHint as ItemCategory,
    occurredAt: doc.occurredAt,
    location: {
      ...(doc.campusZone ? { campusZone: doc.campusZone } : {}),
      venueLabel: doc.venueLabel,
      cityOrArea: doc.cityOrArea,
    },
    ...(doc.storageLocation ? { storageLocation: doc.storageLocation } : {}),
    ...(doc.structuredAttributes
      ? { structuredAttributes: doc.structuredAttributes }
      : {}),
    privateMediaIds,
    zeroPhotoReport: doc.zeroPhotoReport,
    hasConfidentialEvidence: doc.hasConfidentialEvidence,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function mapStoredMatchToDomain(doc: StoredMatchDocument): MatchCandidate {
  const contradictions: ContradictionFlag[] = (doc.contradictionSummaries ?? []).map(
    (summary, idx) => ({
      id: `${doc.id}_c_${idx + 1}`,
      dimension: 'distinctive',
      severity: summary.toLowerCase().includes('[major]')
        ? 'major'
        : summary.toLowerCase().includes('[disqualifying]')
          ? 'disqualifying'
          : 'minor',
      summary: summary.replace(/^\[(minor|major|disqualifying)\]\s*/i, ''),
      lostEvidence: doc.lostTitle ?? 'Lost report evidence',
      foundEvidence: doc.foundTitle ?? 'Found report evidence',
    }),
  );

  const lostSummary: MatchItemSummary | undefined = doc.lostTitle
    ? {
        title: doc.lostTitle,
        venueLabel: doc.lostVenue ?? 'Campus',
        occurredAt: doc.lostOccurredAt ?? doc.createdAt,
        hasPhoto: Boolean(doc.lostHasPhoto),
        categoryHint: (doc.lostCategory ?? 'other') as ItemCategory,
      }
    : undefined;

  const foundSummary: MatchItemSummary | undefined = doc.foundTitle
    ? {
        title: doc.foundTitle,
        venueLabel: doc.foundVenue ?? 'Campus',
        occurredAt: doc.foundOccurredAt ?? doc.createdAt,
        hasPhoto: Boolean(doc.foundHasPhoto),
        categoryHint: (doc.foundCategory ?? 'other') as ItemCategory,
        ...(doc.storageLocation ? { storageLocation: doc.storageLocation } : {}),
      }
    : undefined;

  const overall = Number(doc.overallScore ?? 0);
  const confidenceLevel: MatchConfidenceLevel =
    doc.confidenceLevel ??
    (overall >= 78 && contradictions.every((c) => c.severity === 'minor')
      ? 'strong_match'
      : overall >= 50
        ? 'possible_match'
        : 'weak_match');

  return {
    id: doc.id,
    investigationId: doc.jobId,
    lostReportId: doc.lostReportId,
    foundReportId: doc.foundReportId,
    ownerUid: doc.ownerUid,
    finderUid: doc.finderUid,
    status: doc.status,
    confidenceLevel,
    scores: {
      visual: Number(doc.visualScore ?? overall),
      semantic: Number(doc.semanticScore ?? overall),
      spatial: Number(doc.spatialScore ?? overall),
      temporal: Number(doc.temporalScore ?? overall),
      distinctive: Number(doc.distinctiveScore ?? overall),
      overall,
      coverageScore: Number(doc.coverageScore ?? 60),
    },
    contradictions,
    supportingSignals: doc.supportingSignals ?? [],
    missingEvidenceNotes: doc.missingEvidenceNotes ?? [],
    explainableSummary: doc.explainableSummary,
    ...(lostSummary ? { lostSummary } : {}),
    ...(foundSummary ? { foundSummary } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function mapStoredClaimToDomain(doc: StoredClaimDocument): VerificationChallenge {
  const ids = doc.questionIds ?? [];
  const prompts = doc.questionPrompts ?? [];
  const aspects = doc.targetAspects ?? [];
  const questions = ids.map((qId, idx) => ({
    questionId: qId,
    prompt: prompts[idx] ?? 'Describe one unique detail of this item.',
    targetAspect: aspects[idx] ?? 'identifying detail',
  }));

  const subIds = doc.submittedQuestionIds ?? [];
  const subTexts = doc.submittedAnswerTexts ?? [];
  const subDont = doc.submittedDontRemember ?? [];
  const submittedAnswers = subIds.map((qId, idx) => ({
    questionId: qId,
    answer: subTexts[idx] ?? '',
    dontRemember: subDont[idx] === 'true',
  }));

  return {
    id: doc.id,
    matchCandidateId: doc.matchId,
    lostReportId: doc.lostReportId,
    foundReportId: doc.foundReportId,
    claimantUid: doc.claimantUid,
    responderUid: doc.responderUid,
    status: doc.status,
    questions,
    currentStepIndex: Number(doc.currentStepIndex ?? 0),
    submittedAnswers,
    evidenceMediaIds: doc.evidenceMediaIds ?? [],
    attemptCount: Number(doc.attemptCount ?? 0),
    maxAttempts: Number(doc.maxAttempts ?? 3),
    ...(doc.assessmentOutcome ? { assessmentOutcome: doc.assessmentOutcome } : {}),
    ...(doc.recommendedAction ? { recommendedAction: doc.recommendedAction } : {}),
    ...(doc.evaluationRationale
      ? { evaluationRationale: doc.evaluationRationale }
      : {}),
    ...(doc.reviewerNotes ? { reviewerNotes: doc.reviewerNotes } : {}),
    ...(doc.escalatedReason ? { escalatedReason: doc.escalatedReason } : {}),
    ...(doc.fraudFlags ? { fraudFlags: doc.fraudFlags } : {}),
    ...(doc.cooldownUntil ? { cooldownUntil: doc.cooldownUntil } : {}),
    ...(typeof doc.highValueReviewRequired === 'boolean'
      ? { highValueReviewRequired: doc.highValueReviewRequired }
      : {}),
    ...(typeof doc.confidenceScore === 'number'
      ? { confidenceScore: doc.confidenceScore }
      : {}),
    ...(typeof doc.requiresAdminApproval === 'boolean'
      ? { requiresAdminApproval: doc.requiresAdminApproval }
      : {}),
    ...(doc.approvedByUid ? { approvedByUid: doc.approvedByUid } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function mapStoredAgentJobToDomain(doc: StoredAgentJobDocument): Investigation {
  return {
    id: doc.id,
    triggerReportId: doc.triggerReportId,
    triggerReportType: doc.triggerReportType,
    status: doc.status,
    ...(doc.caseState ? { caseState: doc.caseState } : {}),
    ...(doc.eventType ? { eventType: doc.eventType } : {}),
    ...(doc.idempotencyKey ? { idempotencyKey: doc.idempotencyKey } : {}),
    ...(typeof doc.clarificationRound === 'number'
      ? { clarificationRound: doc.clarificationRound }
      : {}),
    ...(doc.reportVersion ? { reportVersion: doc.reportVersion } : {}),
    candidatesEvaluated: Number(doc.candidatesEvaluated ?? 0),
    topMatchScore: typeof doc.topMatchScore === 'number' ? doc.topMatchScore : null,
    startedAt: doc.createdAt,
    completedAt: doc.updatedAt,
    ...(doc.errorMessage ? { errorMessage: doc.errorMessage } : {}),
    ...(typeof doc.attemptCount === 'number'
      ? { attemptCount: doc.attemptCount }
      : {}),
  };
}

function mapStoredAgentEventToDomain(doc: StoredAgentEventDocument): AgentActivityLog {
  return {
    id: doc.id,
    investigationId: doc.jobId,
    ...(doc.reportId ? { reportId: doc.reportId } : {}),
    agent: doc.agent,
    action: doc.action,
    durationMs: Number(doc.durationMs ?? 0),
    summary: doc.summary,
    ...(doc.outcome ? { outcome: doc.outcome } : {}),
    inputRefs: [],
    outputSummary: {},
    createdAt: doc.createdAt,
  };
}

function writePrecondition(snapshot: object | null): NonNullable<FirestoreRestWrite['currentDocument']> {
  const updated = (snapshot as { [firestoreUpdateTime]?: string } | null)?.[firestoreUpdateTime];
  return updated ? { updateTime: updated } : { exists: Boolean(snapshot) };
}

function mapStoredRecoveryToDomain(
  doc: StoredRecoveryDocument,
  actor?: AuthenticatedActor,
): HandoverRecord {
  const activeCollectionStatuses: HandoverStatus[] = [
    'authorized',
    'handover_pending_confirmation',
    'scheduled',
  ];
  const notExpired =
    !doc.authorizationExpiresAt ||
    Date.parse(doc.authorizationExpiresAt) > Date.now();
  const canRevealCodeToOwner =
    Boolean(actor && actor.uid === doc.ownerUid) &&
    activeCollectionStatuses.includes(doc.status) &&
    notExpired &&
    !doc.codeUsedAt &&
    !doc.revokedAt;

  const recoveryCode =
    canRevealCodeToOwner && doc.sealedRecoveryCode
      ? unsealRecoveryCode(doc.sealedRecoveryCode, doc.id, doc.ownerUid) ?? undefined
      : undefined;

  return {
    id: doc.id,
    matchCandidateId: doc.matchId,
    claimId: doc.claimId,
    ownerUid: doc.ownerUid,
    finderUid: doc.finderUid,
    status: doc.status,
    ...(recoveryCode ? { recoveryCode } : {}),
    ...(doc.authorizationExpiresAt
      ? { authorizationExpiresAt: doc.authorizationExpiresAt }
      : {}),
    ...(doc.codeIssuedAt ? { codeIssuedAt: doc.codeIssuedAt } : {}),
    ...(doc.codeVerifiedAt ? { codeVerifiedAt: doc.codeVerifiedAt } : {}),
    ...(doc.codeUsedAt ? { codeUsedAt: doc.codeUsedAt } : {}),
    ...(typeof doc.codeAttempts === 'number'
      ? { codeAttempts: doc.codeAttempts }
      : {}),
    ...(doc.codeLockedUntil ? { codeLockedUntil: doc.codeLockedUntil } : {}),
    ...(doc.revokedAt ? { revokedAt: doc.revokedAt } : {}),
    ...(doc.authorizedByUid ? { authorizedByUid: doc.authorizedByUid } : {}),
    ...(doc.confirmedByFinderAt
      ? { confirmedByFinderAt: doc.confirmedByFinderAt }
      : {}),
    ...(doc.confirmedByOwnerAt
      ? { confirmedByOwnerAt: doc.confirmedByOwnerAt }
      : {}),
    ...(doc.meetingLocation ? { meetingLocation: doc.meetingLocation } : {}),
    ...(doc.scheduledFor ? { scheduledFor: doc.scheduledFor } : {}),
    ...(doc.notes ? { notes: doc.notes } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function mapStoredMediaAnalysisToDomain(
  doc: StoredMediaAnalysisDocument,
  cached: boolean,
): MediaAnalysisResult {
  return {
    mediaId: doc.mediaId,
    imageHash: doc.imageHash,
    modelUsed: doc.modelUsed,
    itemName: doc.itemName,
    canonicalCategory: doc.canonicalCategory,
    brand: doc.brand,
    model: doc.model,
    primaryColors: doc.primaryColors ?? [],
    secondaryColors: doc.secondaryColors ?? [],
    materials: doc.materials ?? [],
    shapeAndSize: doc.shapeAndSize,
    physicalCondition: doc.physicalCondition,
    distinctiveMarks: doc.distinctiveMarks ?? [],
    structuredDescription: doc.structuredDescription,
    unknownAttributes: doc.unknownAttributes ?? [],
    cached,
    analyzedAt: doc.updatedAt,
  };
}

const REPORT_STATUS_RANK: Record<ReportStatus, number> = {
  open: 0,
  investigating: 1,
  matched: 2,
  verification_pending: 3,
  under_review: 4,
  verified: 5,
  handover_scheduled: 6,
  reunited: 7,
  closed: 8,
};

function maxReportStatus(a: ReportStatus, b: ReportStatus): ReportStatus {
  return REPORT_STATUS_RANK[b] > REPORT_STATUS_RANK[a] ? b : a;
}

export class FirestorePersistenceService {
  private readonly client: FirestoreRestClient;

  constructor(client: FirestoreRestClient) {
    this.client = client;
  }

  // These collections authorize reads using document ownership. A missing document
  // can therefore return PERMISSION_DENIED. Creation still uses exists:false and
  // Firestore independently enforces the collection's write rules.
  private async readForUpsert<T>(collection: string, id: string, idToken: string): Promise<T | null> {
    try {
      return await this.client.getDocument<T>(collection, id, idToken);
    } catch (error) {
      if (error instanceof FirestoreRestError && error.firestoreStatus === 'PERMISSION_DENIED') {
        return null;
      }
      throw error;
    }
  }

  public async hasAdminGrant(uid: string, idToken: string): Promise<boolean> {
    try {
      const grant = await this.client.getDocument<{ uid: string }>(
        'admins',
        uid,
        idToken,
      );
      return Boolean(grant && grant.uid === uid);
    } catch {
      return false;
    }
  }

  public async ensureUserProfile(
    actor: AuthenticatedActor,
    displayName: string | undefined,
    idToken: string,
  ): Promise<UserProfile> {
    const existing = await this.client.getDocument<UserProfile>(
      'users',
      actor.uid,
      idToken,
    );
    if (existing) {
      return {
        ...existing,
        role: actor.role,
      };
    }

    const safeDisplayName = (
      displayName?.trim() ||
      actor.email?.split('@')[0] ||
      'Reclaim User'
    ).slice(0, 100);
    const safeEmail = (actor.email ?? `${actor.uid}@users.reclaim.invalid`).slice(
      0,
      254,
    );

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('users', actor.uid),
        fields: {
          uid: encodeFirestoreValue(actor.uid),
          displayName: encodeFirestoreValue(safeDisplayName),
          email: encodeFirestoreValue(safeEmail),
          role: encodeFirestoreValue('member'),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    await this.client.commitWrites([write], idToken);
    const created = await this.client.getDocument<UserProfile>(
      'users',
      actor.uid,
      idToken,
    );
    if (!created) {
      throw new Error('Failed to load newly created user profile.');
    }
    return {
      ...created,
      role: actor.role,
    };
  }

  public async grantAdminRole(
    targetUid: string,
    grantedByUid: string,
    idToken: string,
  ): Promise<void> {
    const grantWrite: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('admins', targetUid),
        fields: {
          uid: encodeFirestoreValue(targetUid),
          grantedByUid: encodeFirestoreValue(grantedByUid),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'grantedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };
    await this.client.commitWrites([grantWrite], idToken);
  }

  public async createPrivateMedia(
    actor: AuthenticatedActor,
    input: UploadPrivateMediaInput,
    decodedByteLength: number,
    idToken: string,
  ): Promise<{
    mediaId: string;
    mimeType: StoredPrivateMediaDocument['mimeType'];
    byteSize: number;
  }> {
    const mediaId = `med_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const sanitizedFileName =
      input.fileName.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'evidence.jpg';

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('privateMedia', mediaId),
        fields: {
          id: encodeFirestoreValue(mediaId),
          ownerUid: encodeFirestoreValue(actor.uid),
          mimeType: encodeFirestoreValue(input.mimeType),
          byteSize: encodeFirestoreValue(decodedByteLength),
          base64Data: encodeFirestoreValue(input.base64Data),
          fileName: encodeFirestoreValue(sanitizedFileName),
          isSensitiveDocument: encodeFirestoreValue(
            Boolean(input.isSensitiveDocument),
          ),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    await this.client.commitWrites([write], idToken);
    return {
      mediaId,
      mimeType: input.mimeType,
      byteSize: decodedByteLength,
    };
  }

  public async getPrivateMediaById(
    mediaId: string,
    idToken: string,
  ): Promise<StoredPrivateMediaDocument | null> {
    return this.client.getDocument<StoredPrivateMediaDocument>(
      'privateMedia',
      mediaId,
      idToken,
    );
  }

  public async getMediaAnalysisById(
    mediaId: string,
    idToken: string,
  ): Promise<MediaAnalysisResult | null> {
    const doc = await this.client.getDocument<StoredMediaAnalysisDocument>(
      'mediaAnalysis',
      mediaId,
      idToken,
    );
    return doc ? mapStoredMediaAnalysisToDomain(doc, true) : null;
  }

  public async upsertMediaAnalysis(
    ownerUid: string,
    analysis: Omit<MediaAnalysisResult, 'cached' | 'analyzedAt'>,
    idToken: string,
  ): Promise<MediaAnalysisResult> {
    const existing = await this.readForUpsert<StoredMediaAnalysisDocument>(
      'mediaAnalysis',
      analysis.mediaId,
      idToken,
    );

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(analysis.mediaId),
      mediaId: encodeFirestoreValue(analysis.mediaId),
      ownerUid: encodeFirestoreValue(ownerUid),
      imageHash: encodeFirestoreValue(analysis.imageHash),
      modelUsed: encodeFirestoreValue(analysis.modelUsed),
      itemName: encodeFirestoreValue(analysis.itemName),
      canonicalCategory: encodeFirestoreValue(analysis.canonicalCategory),
      brand: encodeFirestoreValue(analysis.brand || 'unknown'),
      model: encodeFirestoreValue(analysis.model || 'unknown'),
      primaryColors: encodeFirestoreValue(analysis.primaryColors),
      secondaryColors: encodeFirestoreValue(analysis.secondaryColors),
      materials: encodeFirestoreValue(analysis.materials),
      shapeAndSize: encodeFirestoreValue(analysis.shapeAndSize || 'unknown'),
      physicalCondition: encodeFirestoreValue(analysis.physicalCondition || 'unknown'),
      distinctiveMarks: encodeFirestoreValue(analysis.distinctiveMarks),
      structuredDescription: encodeFirestoreValue(analysis.structuredDescription),
      unknownAttributes: encodeFirestoreValue(analysis.unknownAttributes),
      ...(existing ? { createdAt: { timestampValue: existing.createdAt } } : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('mediaAnalysis', analysis.mediaId),
        fields,
      },
      currentDocument: { exists: Boolean(existing) },
      updateTransforms: existing
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    await this.client.commitWrites([write], idToken);
    const saved = await this.client.getDocument<StoredMediaAnalysisDocument>(
      'mediaAnalysis',
      analysis.mediaId,
      idToken,
    );
    if (!saved) {
      throw new Error('Failed to read persisted mediaAnalysis.');
    }
    return mapStoredMediaAnalysisToDomain(saved, false);
  }

  public async createReport(
    actor: AuthenticatedActor,
    input: CreateReportInput,
    idToken: string,
    idempotencyKey?: string,
  ): Promise<{ report: Report; privateEvidenceId: string | null; replayed?: true }> {
    const suffix = idempotencyKey
      ? crypto.createHash('sha256').update(JSON.stringify([actor.uid, idempotencyKey])).digest('hex')
      : crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    const reportId = `rep_${suffix}`;
    const evidenceId = `ev_${suffix}`;
    const loadReplay = async () => {
      const saved = await this.readForUpsert<StoredReportDocument>('reports', reportId, idToken);
      if (!saved || saved.reporterUid !== actor.uid) return null;
      const evidence = saved.hasConfidentialEvidence
        ? await this.client.getDocument<StoredPrivateEvidenceDocument>('privateEvidence', evidenceId, idToken)
        : null;
      if (saved.hasConfidentialEvidence && !evidence) {
        throw new Error('Report evidence could not be read back.');
      }
      return {
        report: mapStoredReportToDomain(saved, evidence?.privateMediaIds ?? []),
        privateEvidenceId: evidence?.id ?? null,
        replayed: true as const,
      };
    };
    if (idempotencyKey) {
      const replay = await loadReplay();
      if (replay) return replay;
    }

    for (const mediaId of input.privateMediaIds) {
      const mediaDoc = await this.client.getDocument<StoredPrivateMediaDocument>(
        'privateMedia',
        mediaId,
        idToken,
      );
      if (!mediaDoc) {
        throw new AppHttpError(
          400,
          'INVALID_MEDIA_REF',
          `Referenced photo ${mediaId} does not exist.`,
        );
      }
      if (!isAuthorizedForRecord(actor, [mediaDoc.ownerUid])) {
        throw new AppHttpError(
          403,
          'FORBIDDEN_MEDIA_REF',
          'You cannot attach a photo owned by another user.',
        );
      }
    }

    const hasClues = input.confidentialClues.length > 0;
    const hasMedia = input.privateMediaIds.length > 0;
    const hasConfidentialEvidence = hasClues || hasMedia;
    const structuredAttributes = cleanStructuredAttributes(
      input.structuredAttributes,
    );

    const reportFields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(reportId),
      type: encodeFirestoreValue(input.type),
      status: encodeFirestoreValue('open'),
      reporterUid: encodeFirestoreValue(actor.uid),
      title: encodeFirestoreValue(input.title),
      description: encodeFirestoreValue(input.description),
      categoryHint: encodeFirestoreValue(input.categoryHint),
      occurredAt: encodeFirestoreValue(input.occurredAt),
      venueLabel: encodeFirestoreValue(input.location.venueLabel),
      cityOrArea: encodeFirestoreValue(input.location.cityOrArea),
      zeroPhotoReport: encodeFirestoreValue(!hasMedia),
      hasConfidentialEvidence: encodeFirestoreValue(hasConfidentialEvidence),
      privateMediaCount: encodeFirestoreValue(input.privateMediaIds.length),
    };

    if (input.location.campusZone) {
      reportFields.campusZone = encodeFirestoreValue(input.location.campusZone);
    }
    if (input.storageLocation) {
      reportFields.storageLocation = encodeFirestoreValue(input.storageLocation);
    }
    if (structuredAttributes) {
      reportFields.structuredAttributes = encodeFirestoreValue(structuredAttributes);
    }

    const reportWrite: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('reports', reportId),
        fields: reportFields,
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const writes = [reportWrite];

    let privateEvidenceId: string | null = null;
    if (hasConfidentialEvidence) {
      privateEvidenceId = evidenceId;
      const evWrite: FirestoreRestWrite = {
        update: {
          name: this.client.documentPath('privateEvidence', privateEvidenceId),
          fields: {
            id: encodeFirestoreValue(privateEvidenceId),
            reportId: encodeFirestoreValue(reportId),
            ownerUid: encodeFirestoreValue(actor.uid),
            cluePrompts: encodeFirestoreValue(
              input.confidentialClues.map((c) => c.promptHint),
            ),
            clueSecrets: encodeFirestoreValue(
              input.confidentialClues.map((c) => c.secretDetail),
            ),
            privateMediaIds: encodeFirestoreValue(input.privateMediaIds),
          },
        },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      };
      writes.push(evWrite);
    }

    try {
      await this.client.commitWrites(writes, idToken);
    } catch (error) {
      // A concurrent request may have won, or Firestore may have committed
      // before the connection failed. The stable report ID is the receipt.
      if (idempotencyKey) {
        const replay = await loadReplay().catch(() => null);
        if (replay) return replay;
      }
      throw error;
    }

    const saved = await this.client.getDocument<StoredReportDocument>(
      'reports',
      reportId,
      idToken,
    );
    if (!saved) {
      throw new Error('Report persisted but could not be read back.');
    }

    return {
      report: mapStoredReportToDomain(saved, input.privateMediaIds),
      privateEvidenceId,
    };
  }

  public async listReportsForActor(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<Report[]> {
    const [docs, evidenceDocs, matches, claims, recoveries, jobs] =
      await Promise.all([
        this.client.runQuery<StoredReportDocument>('reports', idToken, {
          where:
            actor.role === 'admin'
              ? undefined
              : {
                  fieldFilter: {
                    field: { fieldPath: 'reporterUid' },
                    op: 'EQUAL',
                    value: encodeFirestoreValue(actor.uid),
                  },
                },
          limit: 50,
        }),
        this.client.runQuery<StoredPrivateEvidenceDocument>(
          'privateEvidence',
          idToken,
          {
            where:
              actor.role === 'admin'
                ? undefined
                : {
                    fieldFilter: {
                      field: { fieldPath: 'ownerUid' },
                      op: 'EQUAL',
                      value: encodeFirestoreValue(actor.uid),
                    },
                  },
            limit: 50,
          },
        ),
        this.listMatchesForActor(actor, idToken).catch(() => []),
        this.listClaimsForActor(actor, idToken).catch(() => []),
        this.listRecoveriesForActor(actor, idToken).catch(() => []),
        this.listAgentJobsForActor(actor, idToken).catch(() => []),
      ]);

    const mediaByReportId = new Map<string, string[]>();
    for (const ev of evidenceDocs) {
      if (Array.isArray(ev.privateMediaIds) && ev.privateMediaIds.length > 0) {
        mediaByReportId.set(ev.reportId, ev.privateMediaIds);
      }
    }

    const matchById = new Map(matches.map((m) => [m.id, m]));
    const derivedStatusByReportId = new Map<string, ReportStatus>();

    const bump = (reportId: string, nextStatus: ReportStatus) => {
      const prev = derivedStatusByReportId.get(reportId) ?? 'open';
      derivedStatusByReportId.set(reportId, maxReportStatus(prev, nextStatus));
    };

    for (const job of jobs) {
      if (
        job.status === 'pending' ||
        job.status === 'analyzing' ||
        job.status === 'searching'
      ) {
        bump(job.triggerReportId, 'investigating');
      }
    }

    for (const m of matches) {
      if (m.status === 'rejected') continue;
      if (m.status === 'reunited') {
        bump(m.lostReportId, 'reunited');
        bump(m.foundReportId, 'reunited');
      } else if (m.status === 'verified') {
        bump(m.lostReportId, 'handover_scheduled');
        bump(m.foundReportId, 'handover_scheduled');
      } else if (m.status === 'under_review') {
        bump(m.lostReportId, 'under_review');
        bump(m.foundReportId, 'under_review');
      } else if (m.status === 'verification_requested') {
        bump(m.lostReportId, 'verification_pending');
        bump(m.foundReportId, 'verification_pending');
      } else {
        bump(m.lostReportId, 'matched');
        bump(m.foundReportId, 'matched');
      }
    }

    for (const claim of claims) {
      if (claim.status === 'passed' || claim.status === 'admin_override' || claim.requiresAdminApproval) {
        bump(claim.lostReportId, 'under_review');
        bump(claim.foundReportId, 'under_review');
      } else if (
        claim.status === 'pending' ||
        claim.status === 'in_progress' ||
        claim.status === 'failed' ||
        claim.status === 'locked'
      ) {
        bump(claim.lostReportId, 'verification_pending');
        bump(claim.foundReportId, 'verification_pending');
      }
    }

    for (const rec of recoveries) {
      const m = matchById.get(rec.matchCandidateId);
      if (!m) continue;
      if (rec.status === 'completed') {
        bump(m.lostReportId, 'reunited');
        bump(m.foundReportId, 'reunited');
      } else if (rec.status === 'authorized' || rec.status === 'scheduled') {
        bump(m.lostReportId, 'handover_scheduled');
        bump(m.foundReportId, 'handover_scheduled');
      } else if (rec.status === 'pending_authorization') {
        bump(m.lostReportId, 'under_review');
        bump(m.foundReportId, 'under_review');
      }
    }

    return docs
      .map((doc) => {
        const persisted = doc.status as ReportStatus;
        const derived = derivedStatusByReportId.get(doc.id);
        const effective =
          persisted === 'closed' || persisted === 'reunited'
            ? persisted
            : derived
              ? maxReportStatus(persisted, derived)
              : persisted;
        return mapStoredReportToDomain(
          doc,
          mediaByReportId.get(doc.id) ?? [],
          effective,
        );
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  public async getReportById(
    reportId: string,
    idToken: string,
    actor?: AuthenticatedActor,
  ): Promise<Report | null> {
    const doc = await this.client.getDocument<StoredReportDocument>(
      'reports',
      reportId,
      idToken,
    );
    if (!doc) return null;

    let mediaIds: string[] = [];
    if (
      actor &&
      isAuthorizedForRecord(actor, [doc.reporterUid]) &&
      (doc.privateMediaCount > 0 || doc.hasConfidentialEvidence)
    ) {
      const evidenceDocs = await this.listPrivateEvidenceForReport(
        reportId,
        actor,
        idToken,
      );
      mediaIds = evidenceDocs.flatMap((ev) => ev.privateMediaIds ?? []);
    }

    return mapStoredReportToDomain(doc, mediaIds);
  }

  public async updateReportForActor(
    reportId: string,
    actor: AuthenticatedActor,
    input: UpdateReportInput,
    idToken: string,
  ): Promise<Report> {
    const existing = await this.client.getDocument<StoredReportDocument>(
      'reports',
      reportId,
      idToken,
    );
    if (!existing) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Report not found.');
    }
    if (!isAuthorizedForRecord(actor, [existing.reporterUid])) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'You are not authorized to edit this report.',
      );
    }
    if (
      actor.role !== 'admin' &&
      (existing.status === 'reunited' || existing.status === 'closed')
    ) {
      throw new AppHttpError(
        409,
        'REPORT_LOCKED',
        'Closed or recovered reports cannot be modified.',
      );
    }

    let nextMediaCount = existing.privateMediaCount;
    let nextZeroPhoto = existing.zeroPhotoReport;
    let nextHasConfidential = existing.hasConfidentialEvidence;

    if (Array.isArray(input.privateMediaIds)) {
      for (const mediaId of input.privateMediaIds) {
        const mediaDoc = await this.client.getDocument<StoredPrivateMediaDocument>(
          'privateMedia',
          mediaId,
          idToken,
        );
        if (!mediaDoc || !isAuthorizedForRecord(actor, [mediaDoc.ownerUid])) {
          throw new AppHttpError(
            400,
            'INVALID_MEDIA_REF',
            `Referenced photo ${mediaId} is missing or unauthorized.`,
          );
        }
      }
      nextMediaCount = input.privateMediaIds.length;
      nextZeroPhoto = input.privateMediaIds.length === 0;
      nextHasConfidential =
        existing.hasConfidentialEvidence || input.privateMediaIds.length > 0;

      const existingEvs = await this.listPrivateEvidenceForReport(
        reportId,
        actor,
        idToken,
      );
      if (existingEvs.length > 0) {
        const ev = existingEvs[0];
        const evWrite: FirestoreRestWrite = {
          update: {
            name: this.client.documentPath('privateEvidence', ev.id),
            fields: {
              id: encodeFirestoreValue(ev.id),
              reportId: encodeFirestoreValue(ev.reportId),
              ownerUid: encodeFirestoreValue(ev.ownerUid),
              cluePrompts: encodeFirestoreValue(ev.cluePrompts),
              clueSecrets: encodeFirestoreValue(ev.clueSecrets),
              privateMediaIds: encodeFirestoreValue(input.privateMediaIds),
              createdAt: { timestampValue: ev.createdAt },
            },
          },
          currentDocument: { exists: true },
          updateTransforms: [
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        };
        await this.client.commitWrites([evWrite], idToken);
      } else if (input.privateMediaIds.length > 0) {
        const evId = `ev_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
        const evWrite: FirestoreRestWrite = {
          update: {
            name: this.client.documentPath('privateEvidence', evId),
            fields: {
              id: encodeFirestoreValue(evId),
              reportId: encodeFirestoreValue(reportId),
              ownerUid: encodeFirestoreValue(existing.reporterUid),
              cluePrompts: encodeFirestoreValue([]),
              clueSecrets: encodeFirestoreValue([]),
              privateMediaIds: encodeFirestoreValue(input.privateMediaIds),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        };
        await this.client.commitWrites([evWrite], idToken);
      }
    }

    const nextStructured =
      input.structuredAttributes !== undefined
        ? cleanStructuredAttributes(input.structuredAttributes)
        : existing.structuredAttributes;

    const updatedFields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(existing.id),
      type: encodeFirestoreValue(existing.type),
      status: encodeFirestoreValue(existing.status),
      reporterUid: encodeFirestoreValue(existing.reporterUid),
      title: encodeFirestoreValue(input.title),
      description: encodeFirestoreValue(input.description),
      categoryHint: encodeFirestoreValue(input.categoryHint),
      occurredAt: encodeFirestoreValue(input.occurredAt),
      venueLabel: encodeFirestoreValue(input.location.venueLabel),
      cityOrArea: encodeFirestoreValue(input.location.cityOrArea),
      zeroPhotoReport: encodeFirestoreValue(nextZeroPhoto),
      hasConfidentialEvidence: encodeFirestoreValue(nextHasConfidential),
      privateMediaCount: encodeFirestoreValue(nextMediaCount),
      createdAt: { timestampValue: existing.createdAt },
    };

    const nextCampusZone = input.location.campusZone ?? existing.campusZone;
    if (nextCampusZone) {
      updatedFields.campusZone = encodeFirestoreValue(nextCampusZone);
    }
    const nextStorageLocation = input.storageLocation ?? existing.storageLocation;
    if (nextStorageLocation) {
      updatedFields.storageLocation = encodeFirestoreValue(nextStorageLocation);
    }
    if (nextStructured) {
      updatedFields.structuredAttributes = encodeFirestoreValue(nextStructured);
    }

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('reports', reportId),
        fields: updatedFields,
      },
      currentDocument: { exists: true },
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    await this.client.commitWrites([write], idToken);
    const saved = await this.getReportById(reportId, idToken, actor);
    if (!saved) {
      throw new Error('Updated report could not be reloaded.');
    }
    return saved;
  }

  public async updateReportStatusForOwner(
    reportId: string,
    nextStatus: ReportStatus,
    idToken: string,
  ): Promise<void> {
    const existing = await this.client.getDocument<StoredReportDocument>(
      'reports',
      reportId,
      idToken,
    );
    if (!existing) return;
    if (existing.status === 'closed' || existing.status === 'reunited') return;
    if (existing.status === nextStatus) return;

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(existing.id),
      type: encodeFirestoreValue(existing.type),
      status: encodeFirestoreValue(nextStatus),
      reporterUid: encodeFirestoreValue(existing.reporterUid),
      title: encodeFirestoreValue(existing.title),
      description: encodeFirestoreValue(existing.description),
      categoryHint: encodeFirestoreValue(existing.categoryHint),
      occurredAt: encodeFirestoreValue(existing.occurredAt),
      venueLabel: encodeFirestoreValue(existing.venueLabel),
      cityOrArea: encodeFirestoreValue(existing.cityOrArea),
      zeroPhotoReport: encodeFirestoreValue(existing.zeroPhotoReport),
      hasConfidentialEvidence: encodeFirestoreValue(existing.hasConfidentialEvidence),
      privateMediaCount: encodeFirestoreValue(existing.privateMediaCount),
      createdAt: { timestampValue: existing.createdAt },
    };
    if (existing.campusZone) {
      fields.campusZone = encodeFirestoreValue(existing.campusZone);
    }
    if (existing.storageLocation) {
      fields.storageLocation = encodeFirestoreValue(existing.storageLocation);
    }
    if (existing.structuredAttributes) {
      fields.structuredAttributes = encodeFirestoreValue(existing.structuredAttributes);
    }

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('reports', reportId),
        fields,
      },
      currentDocument: { exists: true },
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };
    await this.client.commitWrites([write], idToken);
  }

  public async closeReportForActor(
    reportId: string,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<Report> {
    const existing = await this.client.getDocument<StoredReportDocument>(
      'reports',
      reportId,
      idToken,
    );
    if (!existing) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Report not found.');
    }
    if (!isAuthorizedForRecord(actor, [existing.reporterUid])) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'You are not authorized to close this report.',
      );
    }
    if (existing.status === 'reunited' && actor.role !== 'admin') {
      throw new AppHttpError(
        409,
        'REPORT_LOCKED',
        'Recovered reports cannot be modified.',
      );
    }
    if (existing.status === 'closed') {
      return mapStoredReportToDomain(existing);
    }

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(existing.id),
      type: encodeFirestoreValue(existing.type),
      status: encodeFirestoreValue('closed'),
      reporterUid: encodeFirestoreValue(existing.reporterUid),
      title: encodeFirestoreValue(existing.title),
      description: encodeFirestoreValue(existing.description),
      categoryHint: encodeFirestoreValue(existing.categoryHint),
      occurredAt: encodeFirestoreValue(existing.occurredAt),
      venueLabel: encodeFirestoreValue(existing.venueLabel),
      cityOrArea: encodeFirestoreValue(existing.cityOrArea),
      zeroPhotoReport: encodeFirestoreValue(existing.zeroPhotoReport),
      hasConfidentialEvidence: encodeFirestoreValue(existing.hasConfidentialEvidence),
      privateMediaCount: encodeFirestoreValue(existing.privateMediaCount),
      createdAt: { timestampValue: existing.createdAt },
    };

    if (existing.campusZone) {
      fields.campusZone = encodeFirestoreValue(existing.campusZone);
    }
    if (existing.storageLocation) {
      fields.storageLocation = encodeFirestoreValue(existing.storageLocation);
    }
    if (existing.structuredAttributes) {
      fields.structuredAttributes = encodeFirestoreValue(existing.structuredAttributes);
    }

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('reports', reportId),
        fields,
      },
      currentDocument: { exists: true },
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    await this.client.commitWrites([write], idToken);

    const existingProfile = await this.getMatchingProfileByReportId(reportId, idToken);
    if (existingProfile) {
      await this.upsertMatchingProfile(
        {
          ...existingProfile,
          reportStatus: 'closed',
        },
        idToken,
      ).catch(() => undefined);
    }

    const saved = await this.getReportById(reportId, idToken, actor);
    if (!saved) {
      throw new Error('Closed report could not be reloaded.');
    }
    return saved;
  }

  public async listPrivateEvidenceForReport(
    reportId: string,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<StoredPrivateEvidenceDocument[]> {
    if (actor.role === 'admin') {
      return this.client.runQuery<StoredPrivateEvidenceDocument>(
        'privateEvidence',
        idToken,
        {
          where: {
            fieldFilter: {
              field: { fieldPath: 'reportId' },
              op: 'EQUAL',
              value: encodeFirestoreValue(reportId),
            },
          },
          limit: 10,
        },
      );
    }

    return this.client.runQuery<StoredPrivateEvidenceDocument>(
      'privateEvidence',
      idToken,
      {
        compositeFilters: [
          {
            fieldFilter: {
              field: { fieldPath: 'reportId' },
              op: 'EQUAL',
              value: encodeFirestoreValue(reportId),
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(actor.uid),
            },
          },
        ],
        compositeOp: 'AND',
        limit: 10,
      },
    );
  }

  public async getMatchingProfileByReportId(
    reportId: string,
    idToken: string,
  ): Promise<MatchingProfileRecord | null> {
    return this.client.getDocument<MatchingProfileRecord>(
      'matchingProfiles',
      reportId,
      idToken,
    );
  }

  public async upsertMatchingProfile(
    profile: Omit<MatchingProfileRecord, 'id' | 'createdAt' | 'updatedAt'>,
    idToken: string,
  ): Promise<MatchingProfileRecord> {
    const existing = await this.readForUpsert<MatchingProfileRecord>(
      'matchingProfiles',
      profile.reportId,
      idToken,
    );

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(profile.reportId),
      reportId: encodeFirestoreValue(profile.reportId),
      reportType: encodeFirestoreValue(profile.reportType),
      reporterUid: encodeFirestoreValue(profile.reporterUid),
      reportStatus: encodeFirestoreValue(profile.reportStatus),
      itemName: encodeFirestoreValue(profile.itemName.slice(0, 120)),
      canonicalCategory: encodeFirestoreValue(profile.canonicalCategory),
      brand: encodeFirestoreValue((profile.brand || 'unknown').slice(0, 80)),
      model: encodeFirestoreValue((profile.model || 'unknown').slice(0, 80)),
      primaryColors: encodeFirestoreValue(profile.primaryColors.slice(0, 5)),
      materials: encodeFirestoreValue(profile.materials.slice(0, 5)),
      shapeAndSize: encodeFirestoreValue((profile.shapeAndSize || 'unknown').slice(0, 160)),
      physicalCondition: encodeFirestoreValue(
        (profile.physicalCondition || 'unknown').slice(0, 160),
      ),
      visibleFeatures: encodeFirestoreValue(profile.visibleFeatures.slice(0, 10)),
      extractedSummary: encodeFirestoreValue(
        profile.extractedSummary.slice(0, 1500),
      ),
      zeroPhotoMode: encodeFirestoreValue(profile.zeroPhotoMode),
      hasPhoto: encodeFirestoreValue(profile.hasPhoto),
      campusZone: encodeFirestoreValue(profile.campusZone),
      venueLabel: encodeFirestoreValue(profile.venueLabel.slice(0, 180)),
      occurredAt: encodeFirestoreValue(profile.occurredAt.slice(0, 40)),
      ...(profile.storageLocation
        ? { storageLocation: encodeFirestoreValue(profile.storageLocation.slice(0, 180)) }
        : {}),
      ...(existing ? { createdAt: { timestampValue: existing.createdAt } } : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('matchingProfiles', profile.reportId),
        fields,
      },
      currentDocument: { exists: Boolean(existing) },
      updateTransforms: existing
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    await this.client.commitWrites([write], idToken);
    const saved = await this.client.getDocument<MatchingProfileRecord>(
      'matchingProfiles',
      profile.reportId,
      idToken,
    );
    if (!saved) {
      throw new Error('MatchingProfile could not be reloaded.');
    }
    return saved;
  }

  public async listActiveOppositeMatchingProfiles(
    oppositeType: ReportType,
    excludeReporterUid: string,
    idToken: string,
    categories: ItemCategory[],
  ): Promise<MatchingProfileRecord[]> {
    const activeStatuses: ReportStatus[] = [
      'open',
      'investigating',
      'matched',
      'verification_pending',
      'under_review',
      'verified',
      'handover_scheduled',
    ];
    const [docs, recoveredDocs] = await Promise.all([
      this.client.runQuery<MatchingProfileRecord>('matchingProfiles', idToken, {
        compositeFilters: [
          {
            fieldFilter: {
              field: { fieldPath: 'reportType' },
              op: 'EQUAL',
              value: encodeFirestoreValue(oppositeType),
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: 'reportStatus' },
              op: 'IN',
              value: encodeFirestoreValue(activeStatuses),
            },
          },
          // Firestore permits at most 30 disjunctions. Larger category
          // families are filtered by the matching agent after retrieval.
          ...(categories.length * activeStatuses.length <= 30 ? [{
            fieldFilter: {
              field: { fieldPath: 'canonicalCategory' },
              op: 'IN' as const,
              value: encodeFirestoreValue(categories),
            },
          }] : []),
        ],
        compositeOp: 'AND',
        limit: 100,
      }),
      this.client
        .runQuery<StoredRecoveredItemDocument>('recoveredItems', idToken, {
          limit: 100,
        })
        .catch(() => []),
    ]);

    const recoveredIds = new Set(recoveredDocs.map((r) => r.reportId));
    return docs.filter(
      (doc) => doc.reporterUid !== excludeReporterUid && !recoveredIds.has(doc.reportId),
    );
  }

  public async isReportRecovered(
    reportId: string,
    idToken: string,
  ): Promise<boolean> {
    const marker = await this.client
      .getDocument<StoredRecoveredItemDocument>('recoveredItems', reportId, idToken)
      .catch(() => null);
    return Boolean(marker);
  }

  public async upsertVerificationChallengeRecord(
    record: Omit<StoredVerificationChallengeRecord, 'id' | 'createdAt' | 'updatedAt'>,
    idToken: string,
  ): Promise<void> {
    const existing =
      await this.client.getDocument<StoredVerificationChallengeRecord>(
        'verificationChallenges',
        record.reportId,
        idToken,
      );

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(record.reportId),
      reportId: encodeFirestoreValue(record.reportId),
      ownerUid: encodeFirestoreValue(record.ownerUid),
      questionIds: encodeFirestoreValue(record.questionIds.slice(0, 5)),
      questionPrompts: encodeFirestoreValue(record.questionPrompts.slice(0, 5)),
      targetAspects: encodeFirestoreValue(record.targetAspects.slice(0, 5)),
      sealedAnswerBlob: encodeFirestoreValue(record.sealedAnswerBlob),
      ...(existing ? { createdAt: { timestampValue: existing.createdAt } } : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('verificationChallenges', record.reportId),
        fields,
      },
      currentDocument: { exists: Boolean(existing) },
      updateTransforms: existing
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    await this.client.commitWrites([write], idToken);
  }

  public async getVerificationChallengeRecord(
    reportId: string,
    idToken: string,
  ): Promise<StoredVerificationChallengeRecord | null> {
    return this.client.getDocument<StoredVerificationChallengeRecord>(
      'verificationChallenges',
      reportId,
      idToken,
    );
  }

  public async getMatchById(
    matchId: string,
    idToken: string,
  ): Promise<MatchCandidate | null> {
    const doc = await this.client.getDocument<StoredMatchDocument>(
      'matches',
      matchId,
      idToken,
    );
    return doc ? mapStoredMatchToDomain(doc) : null;
  }

  public async findExistingMatch(
    lostReportId: string,
    foundReportId: string,
    reporter: Pick<Report, 'type' | 'reporterUid'>,
    idToken: string,
  ): Promise<MatchCandidate | null> {
    const docs = await this.client.runQuery<StoredMatchDocument>(
      'matches',
      idToken,
      {
        // Firestore can only authorize this query when it proves the
        // requester is a participant in every possible result.
        compositeFilters: [
          {
            fieldFilter: {
              field: { fieldPath: reporter.type === 'lost' ? 'ownerUid' : 'finderUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(reporter.reporterUid),
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: 'lostReportId' },
              op: 'EQUAL',
              value: encodeFirestoreValue(lostReportId),
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: 'foundReportId' },
              op: 'EQUAL',
              value: encodeFirestoreValue(foundReportId),
            },
          },
        ],
        compositeOp: 'AND',
        limit: 1,
      },
    );
    return docs.length > 0 ? mapStoredMatchToDomain(docs[0]) : null;
  }

  public async upsertMatchCandidate(
    candidate: Omit<MatchCandidate, 'createdAt' | 'updatedAt'> & {
      ownerUid: string;
      finderUid: string;
    },
    idToken: string,
  ): Promise<MatchCandidate> {
    const existing = await this.readForUpsert<StoredMatchDocument>(
      'matches',
      candidate.id,
      idToken,
    );

    const contradictionSummaries = candidate.contradictions
      .slice(0, 6)
      .map((c) => `[${c.severity}] ${c.summary}`.slice(0, 220));

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(candidate.id),
      jobId: encodeFirestoreValue(candidate.investigationId),
      lostReportId: encodeFirestoreValue(candidate.lostReportId),
      foundReportId: encodeFirestoreValue(candidate.foundReportId),
      ownerUid: encodeFirestoreValue(candidate.ownerUid),
      finderUid: encodeFirestoreValue(candidate.finderUid),
      status: encodeFirestoreValue(
        existing && existing.status !== 'candidate' && existing.status !== 'contradiction_flagged'
          ? existing.status
          : candidate.status,
      ),
      confidenceLevel: encodeFirestoreValue(
        candidate.confidenceLevel ?? 'possible_match',
      ),
      overallScore: encodeFirestoreValue(Math.round(candidate.scores.overall)),
      coverageScore: encodeFirestoreValue(Math.round(candidate.scores.coverageScore)),
      visualScore: encodeFirestoreValue(Math.round(candidate.scores.visual)),
      semanticScore: encodeFirestoreValue(Math.round(candidate.scores.semantic)),
      spatialScore: encodeFirestoreValue(Math.round(candidate.scores.spatial)),
      temporalScore: encodeFirestoreValue(Math.round(candidate.scores.temporal)),
      distinctiveScore: encodeFirestoreValue(Math.round(candidate.scores.distinctive)),
      supportingSignals: encodeFirestoreValue(
        candidate.supportingSignals.slice(0, 8),
      ),
      contradictionSummaries: encodeFirestoreValue(contradictionSummaries),
      missingEvidenceNotes: encodeFirestoreValue(
        candidate.missingEvidenceNotes.slice(0, 5),
      ),
      explainableSummary: encodeFirestoreValue(
        candidate.explainableSummary.slice(0, 1500),
      ),
      ...(candidate.lostSummary
        ? {
            lostTitle: encodeFirestoreValue(candidate.lostSummary.title.slice(0, 140)),
            lostVenue: encodeFirestoreValue(candidate.lostSummary.venueLabel.slice(0, 180)),
            lostOccurredAt: encodeFirestoreValue(candidate.lostSummary.occurredAt.slice(0, 40)),
            lostHasPhoto: encodeFirestoreValue(candidate.lostSummary.hasPhoto),
            lostCategory: encodeFirestoreValue(candidate.lostSummary.categoryHint),
          }
        : {}),
      ...(candidate.foundSummary
        ? {
            foundTitle: encodeFirestoreValue(candidate.foundSummary.title.slice(0, 140)),
            foundVenue: encodeFirestoreValue(candidate.foundSummary.venueLabel.slice(0, 180)),
            foundOccurredAt: encodeFirestoreValue(candidate.foundSummary.occurredAt.slice(0, 40)),
            foundHasPhoto: encodeFirestoreValue(candidate.foundSummary.hasPhoto),
            foundCategory: encodeFirestoreValue(candidate.foundSummary.categoryHint),
            ...(candidate.foundSummary.storageLocation
              ? {
                  storageLocation: encodeFirestoreValue(
                    candidate.foundSummary.storageLocation.slice(0, 180),
                  ),
                }
              : {}),
          }
        : {}),
      ...(existing ? { createdAt: { timestampValue: existing.createdAt } } : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('matches', candidate.id),
        fields,
      },
      currentDocument: { exists: Boolean(existing) },
      updateTransforms: existing
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    await this.client.commitWrites([write], idToken);
    const saved = await this.client.getDocument<StoredMatchDocument>(
      'matches',
      candidate.id,
      idToken,
    );
    if (!saved) {
      throw new Error('Match document could not be reloaded.');
    }
    return mapStoredMatchToDomain(saved);
  }

  public async updateMatchStatus(
    matchId: string,
    nextStatus: MatchStatus,
    idToken: string,
  ): Promise<MatchCandidate> {
    const existing = await this.client.getDocument<StoredMatchDocument>(
      'matches',
      matchId,
      idToken,
    );
    if (!existing) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Match not found.');
    }

    const fields: FirestoreRestWrite['update']['fields'] = {};
    for (const [k, v] of Object.entries(existing)) {
      if (k === 'createdAt') {
        fields.createdAt = { timestampValue: String(v) };
      } else if (k !== 'updatedAt' && v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    fields.status = encodeFirestoreValue(nextStatus);

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('matches', matchId),
        fields,
      },
      currentDocument: { exists: true },
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    await this.client.commitWrites([write], idToken);
    const updated = await this.client.getDocument<StoredMatchDocument>(
      'matches',
      matchId,
      idToken,
    );
    if (!updated) throw new Error('Match status update failed to reload.');
    return mapStoredMatchToDomain(updated);
  }

  public async listMatchesForActor(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<MatchCandidate[]> {
    let raw: StoredMatchDocument[] = [];
    if (actor.role === 'admin') {
      raw = await this.client.runQuery<StoredMatchDocument>('matches', idToken, {
        limit: 50,
      });
    } else {
      const [asOwner, asFinder] = await Promise.all([
        this.client.runQuery<StoredMatchDocument>('matches', idToken, {
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(actor.uid),
            },
          },
          limit: 25,
        }),
        this.client.runQuery<StoredMatchDocument>('matches', idToken, {
          where: {
            fieldFilter: {
              field: { fieldPath: 'finderUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(actor.uid),
            },
          },
          limit: 25,
        }),
      ]);
      const deduped = new Map<string, StoredMatchDocument>();
      for (const item of [...asOwner, ...asFinder]) {
        deduped.set(item.id, item);
      }
      raw = Array.from(deduped.values());
    }

    return raw
      .map(mapStoredMatchToDomain)
      .sort((a, b) => b.scores.overall - a.scores.overall);
  }

  public async findMatchesByFoundReportId(
    foundReportId: string,
    idToken: string,
  ): Promise<MatchCandidate[]> {
    const docs = await this.client.runQuery<StoredMatchDocument>('matches', idToken, {
      where: {
        fieldFilter: {
          field: { fieldPath: 'foundReportId' },
          op: 'EQUAL',
          value: encodeFirestoreValue(foundReportId),
        },
      },
      limit: 50,
    });
    return docs.map(mapStoredMatchToDomain);
  }

  public async getClaimById(
    claimId: string,
    idToken: string,
  ): Promise<VerificationChallenge | null> {
    const doc = await this.client.getDocument<StoredClaimDocument>(
      'claims',
      claimId,
      idToken,
    );
    return doc ? mapStoredClaimToDomain(doc) : null;
  }

  public async findClaimByMatchId(
    matchId: string,
    claimantUid: string,
    idToken: string,
  ): Promise<VerificationChallenge | null> {
    const docs = await this.client.runQuery<StoredClaimDocument>(
      'claims',
      idToken,
      {
        compositeFilters: [
          { fieldFilter: { field: { fieldPath: 'matchId' }, op: 'EQUAL', value: encodeFirestoreValue(matchId) } },
          { fieldFilter: { field: { fieldPath: 'claimantUid' }, op: 'EQUAL', value: encodeFirestoreValue(claimantUid) } },
        ],
        limit: 1,
      },
    );
    return docs.length > 0 ? mapStoredClaimToDomain(docs[0]) : null;
  }

  public async listClaimsByFoundReportId(
    foundReportId: string,
    idToken: string,
  ): Promise<VerificationChallenge[]> {
    const docs = await this.client.runQuery<StoredClaimDocument>(
      'claims',
      idToken,
      {
        where: {
          fieldFilter: {
            field: { fieldPath: 'foundReportId' },
            op: 'EQUAL',
            value: encodeFirestoreValue(foundReportId),
          },
        },
        limit: 50,
      },
    );
    return docs.map(mapStoredClaimToDomain);
  }

  public async listClaimsByClaimantUid(
    claimantUid: string,
    idToken: string,
  ): Promise<VerificationChallenge[]> {
    const docs = await this.client.runQuery<StoredClaimDocument>(
      'claims',
      idToken,
      {
        where: {
          fieldFilter: {
            field: { fieldPath: 'claimantUid' },
            op: 'EQUAL',
            value: encodeFirestoreValue(claimantUid),
          },
        },
        limit: 50,
      },
    );
    return docs.map(mapStoredClaimToDomain);
  }

  public async createClaim(
    claim: Omit<VerificationChallenge, 'createdAt' | 'updatedAt'> & {
      responderUid: string;
    },
    idToken: string,
  ): Promise<VerificationChallenge> {
    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(claim.id),
      matchId: encodeFirestoreValue(claim.matchCandidateId),
      lostReportId: encodeFirestoreValue(claim.lostReportId),
      foundReportId: encodeFirestoreValue(claim.foundReportId),
      claimantUid: encodeFirestoreValue(claim.claimantUid),
      responderUid: encodeFirestoreValue(claim.responderUid),
      status: encodeFirestoreValue(claim.status),
      attemptCount: encodeFirestoreValue(claim.attemptCount),
      maxAttempts: encodeFirestoreValue(claim.maxAttempts),
      currentStepIndex: encodeFirestoreValue(claim.currentStepIndex ?? 0),
      questionIds: encodeFirestoreValue(
        claim.questions.map((q) => q.questionId).slice(0, 5),
      ),
      questionPrompts: encodeFirestoreValue(
        claim.questions.map((q) => q.prompt).slice(0, 5),
      ),
      targetAspects: encodeFirestoreValue(
        claim.questions.map((q) => q.targetAspect).slice(0, 5),
      ),
      submittedQuestionIds: encodeFirestoreValue(
        (claim.submittedAnswers ?? []).map((a) => a.questionId).slice(0, 5),
      ),
      submittedAnswerTexts: encodeFirestoreValue(
        (claim.submittedAnswers ?? []).map((a) => a.answer.slice(0, 500)).slice(0, 5),
      ),
      submittedDontRemember: encodeFirestoreValue(
        (claim.submittedAnswers ?? [])
          .map((a) => (a.dontRemember ? 'true' : 'false'))
          .slice(0, 5),
      ),
      evidenceMediaIds: encodeFirestoreValue((claim.evidenceMediaIds ?? []).slice(0, 5)),
      ...(claim.fraudFlags?.length
        ? { fraudFlags: encodeFirestoreValue(claim.fraudFlags.slice(0, 8)) }
        : {}),
      ...(typeof claim.highValueReviewRequired === 'boolean'
        ? { highValueReviewRequired: encodeFirestoreValue(claim.highValueReviewRequired) }
        : {}),
      ...(typeof claim.requiresAdminApproval === 'boolean'
        ? { requiresAdminApproval: encodeFirestoreValue(claim.requiresAdminApproval) }
        : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('claims', claim.id),
        fields,
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    await this.client.commitWrites([write], idToken);
    const saved = await this.getClaimById(claim.id, idToken);
    if (!saved) {
      throw new Error('Claim could not be reloaded after creation.');
    }
    return saved;
  }

  public async updateClaim(
    claim: VerificationChallenge,
    idToken: string,
  ): Promise<VerificationChallenge> {
    const existing = await this.client.getDocument<StoredClaimDocument>(
      'claims',
      claim.id,
      idToken,
    );
    if (!existing) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Claim not found.');
    }

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(existing.id),
      matchId: encodeFirestoreValue(existing.matchId),
      lostReportId: encodeFirestoreValue(existing.lostReportId),
      foundReportId: encodeFirestoreValue(existing.foundReportId),
      claimantUid: encodeFirestoreValue(existing.claimantUid),
      responderUid: encodeFirestoreValue(existing.responderUid),
      status: encodeFirestoreValue(claim.status),
      attemptCount: encodeFirestoreValue(claim.attemptCount),
      maxAttempts: encodeFirestoreValue(existing.maxAttempts),
      currentStepIndex: encodeFirestoreValue(
        Math.max(0, Math.min(5, Math.round(claim.currentStepIndex ?? 0))),
      ),
      questionIds: encodeFirestoreValue(claim.questions.map((q) => q.questionId).slice(0, 5)),
      questionPrompts: encodeFirestoreValue(claim.questions.map((q) => q.prompt).slice(0, 5)),
      targetAspects: encodeFirestoreValue(
        claim.questions.map((q) => q.targetAspect).slice(0, 5),
      ),
      submittedQuestionIds: encodeFirestoreValue(
        (claim.submittedAnswers ?? []).map((a) => a.questionId).slice(0, 5),
      ),
      submittedAnswerTexts: encodeFirestoreValue(
        (claim.submittedAnswers ?? []).map((a) => a.answer.slice(0, 500)).slice(0, 5),
      ),
      submittedDontRemember: encodeFirestoreValue(
        (claim.submittedAnswers ?? [])
          .map((a) => (a.dontRemember ? 'true' : 'false'))
          .slice(0, 5),
      ),
      evidenceMediaIds: encodeFirestoreValue((claim.evidenceMediaIds ?? []).slice(0, 5)),
      ...(claim.assessmentOutcome
        ? { assessmentOutcome: encodeFirestoreValue(claim.assessmentOutcome) }
        : {}),
      ...(claim.recommendedAction
        ? { recommendedAction: encodeFirestoreValue(claim.recommendedAction) }
        : {}),
      ...(claim.evaluationRationale
        ? {
            evaluationRationale: encodeFirestoreValue(
              claim.evaluationRationale.slice(0, 600),
            ),
          }
        : {}),
      ...(claim.reviewerNotes
        ? { reviewerNotes: encodeFirestoreValue(claim.reviewerNotes.slice(0, 500)) }
        : {}),
      ...(claim.escalatedReason
        ? { escalatedReason: encodeFirestoreValue(claim.escalatedReason.slice(0, 400)) }
        : {}),
      ...(claim.fraudFlags?.length
        ? { fraudFlags: encodeFirestoreValue(claim.fraudFlags.slice(0, 8)) }
        : {}),
      ...(claim.cooldownUntil
        ? { cooldownUntil: encodeFirestoreValue(claim.cooldownUntil.slice(0, 40)) }
        : {}),
      ...(typeof claim.highValueReviewRequired === 'boolean'
        ? { highValueReviewRequired: encodeFirestoreValue(claim.highValueReviewRequired) }
        : {}),
      ...(typeof claim.confidenceScore === 'number'
        ? {
            confidenceScore: encodeFirestoreValue(
              Math.round(claim.confidenceScore),
            ),
          }
        : {}),
      ...(typeof claim.requiresAdminApproval === 'boolean'
        ? {
            requiresAdminApproval: encodeFirestoreValue(
              claim.requiresAdminApproval,
            ),
          }
        : {}),
      ...(claim.approvedByUid
        ? { approvedByUid: encodeFirestoreValue(claim.approvedByUid) }
        : {}),
      createdAt: { timestampValue: existing.createdAt },
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('claims', claim.id),
        fields,
      },
      currentDocument: { exists: true },
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    await this.client.commitWrites([write], idToken);
    const updated = await this.getClaimById(claim.id, idToken);
    if (!updated) throw new Error('Failed to reload updated claim.');
    return updated;
  }

  public async listClaimsForActor(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<VerificationChallenge[]> {
    let raw: StoredClaimDocument[] = [];
    if (actor.role === 'admin') {
      raw = await this.client.runQuery<StoredClaimDocument>('claims', idToken, {
        limit: 50,
      });
    } else {
      const [asClaimant, asResponder] = await Promise.all([
        this.client.runQuery<StoredClaimDocument>('claims', idToken, {
          where: {
            fieldFilter: {
              field: { fieldPath: 'claimantUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(actor.uid),
            },
          },
          limit: 25,
        }),
        this.client.runQuery<StoredClaimDocument>('claims', idToken, {
          where: {
            fieldFilter: {
              field: { fieldPath: 'responderUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(actor.uid),
            },
          },
          limit: 25,
        }),
      ]);
      const deduped = new Map<string, StoredClaimDocument>();
      for (const item of [...asClaimant, ...asResponder]) {
        deduped.set(item.id, item);
      }
      raw = Array.from(deduped.values());
    }
    return raw.map(mapStoredClaimToDomain);
  }

  public async createNotificationIfNew(
    notification: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>,
    idToken: string,
  ): Promise<NotificationItem | null> {
    if (notification.dedupKey) {
      const existingByKey = await this.client
        .runQuery<NotificationItem>('notifications', idToken, {
          compositeFilters: [
            {
              fieldFilter: {
                field: { fieldPath: 'recipientUid' },
                op: 'EQUAL',
                value: encodeFirestoreValue(notification.recipientUid),
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: 'dedupKey' },
                op: 'EQUAL',
                value: encodeFirestoreValue(notification.dedupKey),
              },
            },
          ],
          compositeOp: 'AND',
          limit: 1,
        })
        .catch(() => []);
      if (existingByKey.length > 0) {
        return null;
      }
    } else if (notification.relatedEntityId) {
      const existing = await this.client
        .runQuery<NotificationItem>('notifications', idToken, {
          compositeFilters: [
            {
              fieldFilter: {
                field: { fieldPath: 'recipientUid' },
                op: 'EQUAL',
                value: encodeFirestoreValue(notification.recipientUid),
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: 'kind' },
                op: 'EQUAL',
                value: encodeFirestoreValue(notification.kind),
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: 'relatedEntityId' },
                op: 'EQUAL',
                value: encodeFirestoreValue(notification.relatedEntityId),
              },
            },
          ],
          compositeOp: 'AND',
          limit: 1,
        })
        .catch(() => []);
      if (existing.length > 0) {
        return null;
      }
    }

    const defaultTarget: NotificationNavigationTarget =
      notification.navigationTarget ??
      (notification.kind === 'additional_evidence_required' ? 'reports' : 'matches');

    const dedup = notification.dedupKey ?? (notification.relatedEntityId
      ? JSON.stringify([notification.kind, notification.relatedEntityId])
      : null);
    const suffix = dedup
      ? crypto.createHash('sha256').update(JSON.stringify([notification.recipientUid, dedup])).digest('hex')
      : crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    const id = `not_${suffix}`;
    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(id),
      recipientUid: encodeFirestoreValue(notification.recipientUid),
      kind: encodeFirestoreValue(notification.kind),
      title: encodeFirestoreValue(notification.title.slice(0, 160)),
      message: encodeFirestoreValue(notification.message.slice(0, 1000)),
      navigationTarget: encodeFirestoreValue(defaultTarget),
      ...(notification.relatedEntityId
        ? {
            relatedEntityId: encodeFirestoreValue(
              notification.relatedEntityId.slice(0, 128),
            ),
          }
        : {}),
      ...(notification.dedupKey
        ? { dedupKey: encodeFirestoreValue(notification.dedupKey.slice(0, 160)) }
        : {}),
      read: encodeFirestoreValue(false),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('notifications', id),
        fields,
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    try {
      await this.client.commitWrites([write], idToken);
    } catch (error) {
      if (dedup && error instanceof FirestoreRestError &&
        ['ALREADY_EXISTS', 'FAILED_PRECONDITION'].includes(error.firestoreStatus)) {
        return null;
      }
      throw error;
    }
    return (
      (await this.client.getDocument<NotificationItem>(
        'notifications',
        id,
        idToken,
      )) ?? null
    );
  }

  public async listNotificationsForActor(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<NotificationItem[]> {
    const items = await this.client.runQuery<NotificationItem>(
      'notifications',
      idToken,
      {
        where:
          actor.role === 'admin'
            ? undefined
            : {
                fieldFilter: {
                  field: { fieldPath: 'recipientUid' },
                  op: 'EQUAL',
                  value: encodeFirestoreValue(actor.uid),
                },
              },
        limit: 50,
      },
    );
    return items.sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
  }

  public async markNotificationRead(
    notificationId: string,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<void> {
    const existing = await this.client.getDocument<NotificationItem>(
      'notifications',
      notificationId,
      idToken,
    );
    if (!existing) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Notification not found.');
    }
    if (actor.role !== 'admin' && existing.recipientUid !== actor.uid) {
      throw new AppHttpError(
        403,
        'FORBIDDEN',
        'You are not authorized to modify another user notification.',
      );
    }
    if (existing.read) return;

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('notifications', notificationId),
        fields: {
          id: encodeFirestoreValue(existing.id),
          recipientUid: encodeFirestoreValue(existing.recipientUid),
          kind: encodeFirestoreValue(existing.kind),
          title: encodeFirestoreValue(existing.title),
          message: encodeFirestoreValue(existing.message),
          ...(existing.relatedEntityId
            ? { relatedEntityId: encodeFirestoreValue(existing.relatedEntityId) }
            : {}),
          ...(existing.navigationTarget
            ? { navigationTarget: encodeFirestoreValue(existing.navigationTarget) }
            : {}),
          ...(existing.dedupKey
            ? { dedupKey: encodeFirestoreValue(existing.dedupKey) }
            : {}),
          read: encodeFirestoreValue(true),
          createdAt: { timestampValue: existing.createdAt },
        },
      },
      currentDocument: { exists: true },
    };
    await this.client.commitWrites([write], idToken);
  }

  public async markAllNotificationsRead(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<number> {
    const items = await this.client.runQuery<NotificationItem>(
      'notifications',
      idToken,
      {
        where: {
          fieldFilter: {
            field: { fieldPath: 'recipientUid' },
            op: 'EQUAL',
            value: encodeFirestoreValue(actor.uid),
          },
        },
        limit: 50,
      },
    );

    const unread = items.filter((item) => !item.read);
    if (unread.length === 0) return 0;

    const writes: FirestoreRestWrite[] = unread.map((existing) => ({
      update: {
        name: this.client.documentPath('notifications', existing.id),
        fields: {
          id: encodeFirestoreValue(existing.id),
          recipientUid: encodeFirestoreValue(existing.recipientUid),
          kind: encodeFirestoreValue(existing.kind),
          title: encodeFirestoreValue(existing.title),
          message: encodeFirestoreValue(existing.message),
          ...(existing.relatedEntityId
            ? { relatedEntityId: encodeFirestoreValue(existing.relatedEntityId) }
            : {}),
          ...(existing.navigationTarget
            ? { navigationTarget: encodeFirestoreValue(existing.navigationTarget) }
            : {}),
          ...(existing.dedupKey
            ? { dedupKey: encodeFirestoreValue(existing.dedupKey) }
            : {}),
          read: encodeFirestoreValue(true),
          createdAt: { timestampValue: existing.createdAt },
        },
      },
      currentDocument: { exists: true },
    }));

    await this.client.commitWrites(writes, idToken);
    return unread.length;
  }

  public async getAgentJobById(
    jobId: string,
    idToken: string,
  ): Promise<Investigation | null> {
    const doc = await this.client.getDocument<StoredAgentJobDocument>(
      'agentJobs',
      jobId,
      idToken,
    );
    return doc ? mapStoredAgentJobToDomain(doc) : null;
  }

  public async findAgentJobByIdempotencyKey(
    ownerUid: string,
    idempotencyKey: string,
    idToken: string,
  ): Promise<Investigation | null> {
    const docs = await this.client
      .runQuery<StoredAgentJobDocument>('agentJobs', idToken, {
        compositeFilters: [
          {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(ownerUid),
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: 'idempotencyKey' },
              op: 'EQUAL',
              value: encodeFirestoreValue(idempotencyKey),
            },
          },
        ],
        compositeOp: 'AND',
        limit: 1,
      })
      .catch(() => []);
    return docs.length > 0 ? mapStoredAgentJobToDomain(docs[0]) : null;
  }

  public async listAgentJobsForReport(
    reportId: string,
    ownerUid: string,
    isAdmin: boolean,
    idToken: string,
  ): Promise<Investigation[]> {
    const filters = [
      {
        fieldFilter: {
          field: { fieldPath: 'triggerReportId' },
          op: 'EQUAL' as const,
          value: encodeFirestoreValue(reportId),
        },
      },
      ...(isAdmin
        ? []
        : [
            {
              fieldFilter: {
                field: { fieldPath: 'ownerUid' },
                op: 'EQUAL' as const,
                value: encodeFirestoreValue(ownerUid),
              },
            },
          ]),
    ];

    const raw = await this.client.runQuery<StoredAgentJobDocument>(
      'agentJobs',
      idToken,
      filters.length === 1
        ? { where: filters[0], limit: 15 }
        : { compositeFilters: filters, compositeOp: 'AND', limit: 15 },
    );
    return raw
      .map(mapStoredAgentJobToDomain)
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  }

  public async upsertAgentJob(
    job: {
      id: string;
      triggerReportId: string;
      ownerUid: string;
      triggerReportType: ReportType;
      status: InvestigationStatus;
      caseState?: CaseState;
      eventType?: DomainEventType;
      idempotencyKey?: string;
      clarificationRound?: number;
      reportVersion?: string;
      candidatesEvaluated: number;
      topMatchScore?: number | null;
      attemptCount?: number;
      errorMessage?: string;
    },
    idToken: string,
    createOnly = false,
    expectedAttempt?: number,
  ): Promise<Investigation> {
    const existing = createOnly ? null : await this.readForUpsert<StoredAgentJobDocument>(
      'agentJobs',
      job.id,
      idToken,
    );

    if (expectedAttempt !== undefined && (!existing || (existing.attemptCount ?? 1) !== expectedAttempt)) {
      throw new AppHttpError(409, 'INVESTIGATION_CHANGED', 'This search changed. Refresh before retrying.');
    }

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(job.id),
      triggerReportId: encodeFirestoreValue(job.triggerReportId),
      ownerUid: encodeFirestoreValue(job.ownerUid),
      triggerReportType: encodeFirestoreValue(job.triggerReportType),
      status: encodeFirestoreValue(job.status),
      ...(job.caseState ?? existing?.caseState
        ? { caseState: encodeFirestoreValue(job.caseState ?? existing?.caseState) }
        : {}),
      ...(job.eventType ?? existing?.eventType
        ? { eventType: encodeFirestoreValue((job.eventType ?? existing?.eventType)?.slice(0, 64)) }
        : {}),
      ...(job.idempotencyKey ?? existing?.idempotencyKey
        ? {
            idempotencyKey: encodeFirestoreValue(
              (job.idempotencyKey ?? existing?.idempotencyKey)?.slice(0, 160),
            ),
          }
        : {}),
      ...(typeof (job.clarificationRound ?? existing?.clarificationRound) === 'number'
        ? {
            clarificationRound: encodeFirestoreValue(
              job.clarificationRound ?? existing?.clarificationRound,
            ),
          }
        : {}),
      ...(job.reportVersion ?? existing?.reportVersion
        ? {
            reportVersion: encodeFirestoreValue(
              (job.reportVersion ?? existing?.reportVersion)?.slice(0, 40),
            ),
          }
        : {}),
      candidatesEvaluated: encodeFirestoreValue(
        Math.max(0, Math.round(job.candidatesEvaluated)),
      ),
      ...(typeof job.topMatchScore === 'number'
        ? { topMatchScore: encodeFirestoreValue(Math.round(job.topMatchScore)) }
        : {}),
      ...(typeof job.attemptCount === 'number'
        ? { attemptCount: encodeFirestoreValue(job.attemptCount) }
        : {}),
      ...(job.errorMessage
        ? { errorMessage: encodeFirestoreValue(job.errorMessage.slice(0, 400)) }
        : {}),
      ...(existing ? { createdAt: { timestampValue: existing.createdAt } } : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('agentJobs', job.id),
        fields,
      },
      currentDocument: writePrecondition(existing),
      updateTransforms: existing
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    try {
      await this.client.commitWrites([write], idToken);
    } catch (error) {
      if (expectedAttempt !== undefined && error instanceof FirestoreRestError &&
        ['FAILED_PRECONDITION', 'ABORTED'].includes(error.firestoreStatus)) {
        throw new AppHttpError(409, 'INVESTIGATION_CHANGED', 'This search changed. Refresh before retrying.');
      }
      throw error;
    }
    const saved = await this.client.getDocument<StoredAgentJobDocument>(
      'agentJobs',
      job.id,
      idToken,
    );
    if (!saved) throw new Error('AgentJob could not be reloaded.');
    return mapStoredAgentJobToDomain(saved);
  }

  public async createAgentEvent(
    event: {
      jobId: string;
      reportId?: string;
      ownerUid: string;
      agent: AgentName;
      action: string;
      summary: string;
      outcome?: string;
      durationMs: number;
    },
    idToken: string,
  ): Promise<void> {
    const id = `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('agentEvents', id),
        fields: {
          id: encodeFirestoreValue(id),
          jobId: encodeFirestoreValue(event.jobId),
          ...(event.reportId ? { reportId: encodeFirestoreValue(event.reportId) } : {}),
          ownerUid: encodeFirestoreValue(event.ownerUid),
          agent: encodeFirestoreValue(event.agent),
          action: encodeFirestoreValue(event.action.slice(0, 120)),
          summary: encodeFirestoreValue(event.summary.slice(0, 1500)),
          ...(event.outcome ? { outcome: encodeFirestoreValue(event.outcome.slice(0, 80)) } : {}),
          durationMs: encodeFirestoreValue(
            Math.max(0, Math.min(600000, Math.round(event.durationMs))),
          ),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };
    await this.client.commitWrites([write], idToken);
  }

  public async listAgentJobsForActor(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<Investigation[]> {
    const raw = await this.client.runQuery<StoredAgentJobDocument>(
      'agentJobs',
      idToken,
      {
        where:
          actor.role === 'admin'
            ? undefined
            : {
                fieldFilter: {
                  field: { fieldPath: 'ownerUid' },
                  op: 'EQUAL',
                  value: encodeFirestoreValue(actor.uid),
                },
              },
        limit: 50,
      },
    );
    return raw
      .map(mapStoredAgentJobToDomain)
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  }

  public async listAgentEventsForActor(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<AgentActivityLog[]> {
    const raw = await this.client.runQuery<StoredAgentEventDocument>(
      'agentEvents',
      idToken,
      {
        where:
          actor.role === 'admin'
            ? undefined
            : {
                fieldFilter: {
                  field: { fieldPath: 'ownerUid' },
                  op: 'EQUAL',
                  value: encodeFirestoreValue(actor.uid),
                },
              },
        limit: 50,
      },
    );
    return raw
      .map(mapStoredAgentEventToDomain)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  public async getStoredRecoveryRaw(
    recoveryId: string,
    idToken: string,
  ): Promise<StoredRecoveryDocument | null> {
    return this.client.getDocument<StoredRecoveryDocument>(
      'recoveries',
      recoveryId,
      idToken,
    );
  }

  public async getRecoveryById(
    recoveryId: string,
    idToken: string,
    actor?: AuthenticatedActor,
  ): Promise<HandoverRecord | null> {
    const doc = await this.getStoredRecoveryRaw(recoveryId, idToken);
    return doc ? mapStoredRecoveryToDomain(doc, actor) : null;
  }

  public async findRecoveryByMatchId(
    matchId: string,
    idToken: string,
    actor?: AuthenticatedActor,
  ): Promise<HandoverRecord | null> {
    const docs = await this.client.runQuery<StoredRecoveryDocument>(
      'recoveries',
      idToken,
      {
        where: {
          fieldFilter: {
            field: { fieldPath: 'matchId' },
            op: 'EQUAL',
            value: encodeFirestoreValue(matchId),
          },
        },
        limit: 1,
      },
    );
    return docs.length > 0 ? mapStoredRecoveryToDomain(docs[0], actor) : null;
  }

  public async getFoundClaimLock(
    foundReportId: string,
    idToken: string,
  ): Promise<StoredFoundClaimLock | null> {
    return this.client.getDocument<StoredFoundClaimLock>(
      'foundClaimsLock',
      foundReportId,
      idToken,
    );
  }

  public async upsertPendingRecovery(
    recovery: {
      id: string;
      matchId: string;
      claimId: string;
      ownerUid: string;
      finderUid: string;
      meetingLocation?: string;
      notes?: string;
    },
    idToken: string,
    actor?: AuthenticatedActor,
  ): Promise<HandoverRecord> {
    const existing = await this.getStoredRecoveryRaw(recovery.id, idToken);

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(recovery.id),
      matchId: encodeFirestoreValue(recovery.matchId),
      claimId: encodeFirestoreValue(recovery.claimId),
      ownerUid: encodeFirestoreValue(recovery.ownerUid),
      finderUid: encodeFirestoreValue(recovery.finderUid),
      status: encodeFirestoreValue(
        existing ? existing.status : 'pending_authorization',
      ),
      ...(recovery.meetingLocation
        ? { meetingLocation: encodeFirestoreValue(recovery.meetingLocation.slice(0, 180)) }
        : existing?.meetingLocation
          ? { meetingLocation: encodeFirestoreValue(existing.meetingLocation) }
          : {}),
      ...(recovery.notes
        ? { notes: encodeFirestoreValue(recovery.notes.slice(0, 500)) }
        : existing?.notes
          ? { notes: encodeFirestoreValue(existing.notes) }
          : {}),
      ...(existing ? { createdAt: { timestampValue: existing.createdAt } } : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('recoveries', recovery.id),
        fields,
      },
      currentDocument: { exists: Boolean(existing) },
      updateTransforms: existing
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    await this.client.commitWrites([write], idToken);
    const saved = await this.getRecoveryById(recovery.id, idToken, actor);
    if (!saved) throw new Error('Recovery could not be reloaded.');
    return saved;
  }

  /**
   * Atomically locks the foundReportId via `/foundClaimsLock/{foundReportId}` (`exists: false`)
   * alongside approving the claim, updating the match, and authorizing handover recovery.
   * Only allows overwriting an existing lock if that prior lock's recovery was explicitly cancelled/revoked.
   */
  public async approveClaimAndLockFoundItemAtomic(
    params: {
      foundReportId: string;
      match: MatchCandidate;
      claim: VerificationChallenge;
      recoveryId: string;
      authorizedByUid: string;
      authorizationCodeHash: string;
      sealedRecoveryCode: string;
      authorizationExpiresAt: string;
      codeIssuedAt: string;
      nextClaimStatus: 'approved' | 'admin_override';
      meetingLocation?: string;
      scheduledFor?: string;
      notes?: string;
      actor?: AuthenticatedActor;
    },
    idToken: string,
  ): Promise<HandoverRecord> {
    const existingRecovery = await this.readForUpsert<StoredRecoveryDocument>(
      'recoveries', params.recoveryId, idToken,
    );
    const existingClaim = await this.client.getDocument<StoredClaimDocument>(
      'claims',
      params.claim.id,
      idToken,
    );
    const existingMatch = await this.client.getDocument<StoredMatchDocument>(
      'matches',
      params.match.id,
      idToken,
    );
    if (!existingClaim || !existingMatch) {
      throw new AppHttpError(
        404,
        'NOT_FOUND',
        'Match or verification record no longer exists.',
      );
    }

    const existingLock = await this.getFoundClaimLock(
      params.foundReportId,
      idToken,
    ).catch(() => null);
    let canReplaceCancelledLock = false;
    if (existingLock) {
      const priorRecovery = await this.getStoredRecoveryRaw(
        existingLock.recoveryId,
        idToken,
      ).catch(() => null);
      if (priorRecovery && priorRecovery.status === 'cancelled') {
        canReplaceCancelledLock = true;
      } else {
        throw new AppHttpError(
          409,
          'FOUND_ITEM_ALREADY_CLAIMED',
          'This found item has already been approved for another claimant.',
        );
      }
    }

    const lockWrite: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('foundClaimsLock', params.foundReportId),
        fields: {
          id: encodeFirestoreValue(params.foundReportId),
          foundReportId: encodeFirestoreValue(params.foundReportId),
          matchId: encodeFirestoreValue(params.match.id),
          claimId: encodeFirestoreValue(params.claim.id),
          recoveryId: encodeFirestoreValue(params.recoveryId),
          approvedOwnerUid: encodeFirestoreValue(params.claim.claimantUid),
          finderUid: encodeFirestoreValue(existingMatch.finderUid),
          lockedByUid: encodeFirestoreValue(params.authorizedByUid),
        },
      },
      currentDocument: writePrecondition(canReplaceCancelledLock ? existingLock : null),
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const claimFields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(existingClaim.id),
      matchId: encodeFirestoreValue(existingClaim.matchId),
      lostReportId: encodeFirestoreValue(existingClaim.lostReportId),
      foundReportId: encodeFirestoreValue(existingClaim.foundReportId),
      claimantUid: encodeFirestoreValue(existingClaim.claimantUid),
      responderUid: encodeFirestoreValue(existingClaim.responderUid),
      status: encodeFirestoreValue(params.nextClaimStatus),
      attemptCount: encodeFirestoreValue(existingClaim.attemptCount),
      maxAttempts: encodeFirestoreValue(existingClaim.maxAttempts),
      currentStepIndex: encodeFirestoreValue(
        Number(existingClaim.currentStepIndex ?? 0),
      ),
      questionIds: encodeFirestoreValue(existingClaim.questionIds ?? []),
      questionPrompts: encodeFirestoreValue(existingClaim.questionPrompts ?? []),
      targetAspects: encodeFirestoreValue(existingClaim.targetAspects ?? []),
      submittedQuestionIds: encodeFirestoreValue(
        existingClaim.submittedQuestionIds ?? [],
      ),
      submittedAnswerTexts: encodeFirestoreValue(
        existingClaim.submittedAnswerTexts ?? [],
      ),
      submittedDontRemember: encodeFirestoreValue(
        existingClaim.submittedDontRemember ?? [],
      ),
      evidenceMediaIds: encodeFirestoreValue(existingClaim.evidenceMediaIds ?? []),
      requiresAdminApproval: encodeFirestoreValue(false),
      approvedByUid: encodeFirestoreValue(params.authorizedByUid),
      ...(existingClaim.assessmentOutcome
        ? { assessmentOutcome: encodeFirestoreValue(existingClaim.assessmentOutcome) }
        : {}),
      ...(existingClaim.recommendedAction
        ? { recommendedAction: encodeFirestoreValue(existingClaim.recommendedAction) }
        : {}),
      ...(existingClaim.evaluationRationale
        ? { evaluationRationale: encodeFirestoreValue(existingClaim.evaluationRationale) }
        : {}),
      ...(existingClaim.reviewerNotes
        ? { reviewerNotes: encodeFirestoreValue(existingClaim.reviewerNotes) }
        : {}),
      ...(existingClaim.fraudFlags?.length
        ? { fraudFlags: encodeFirestoreValue(existingClaim.fraudFlags) }
        : {}),
      ...(typeof existingClaim.highValueReviewRequired === 'boolean'
        ? {
            highValueReviewRequired: encodeFirestoreValue(
              existingClaim.highValueReviewRequired,
            ),
          }
        : {}),
      ...(typeof existingClaim.confidenceScore === 'number'
        ? { confidenceScore: encodeFirestoreValue(existingClaim.confidenceScore) }
        : {}),
      createdAt: { timestampValue: existingClaim.createdAt },
    };

    const claimWrite: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('claims', existingClaim.id),
        fields: claimFields,
      },
      currentDocument: writePrecondition(existingClaim),
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const matchFields: FirestoreRestWrite['update']['fields'] = {};
    for (const [k, v] of Object.entries(existingMatch)) {
      if (k === 'createdAt') {
        matchFields.createdAt = { timestampValue: String(v) };
      } else if (k !== 'updatedAt' && v !== undefined) {
        matchFields[k] = encodeFirestoreValue(v);
      }
    }
    matchFields.status = encodeFirestoreValue('verified');

    const matchWrite: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('matches', existingMatch.id),
        fields: matchFields,
      },
      currentDocument: writePrecondition(existingMatch),
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const recoveryFields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(params.recoveryId),
      matchId: encodeFirestoreValue(params.match.id),
      claimId: encodeFirestoreValue(params.claim.id),
      ownerUid: encodeFirestoreValue(existingMatch.ownerUid),
      finderUid: encodeFirestoreValue(existingMatch.finderUid),
      status: encodeFirestoreValue('authorized'),
      authorizationCodeHash: encodeFirestoreValue(params.authorizationCodeHash),
      sealedRecoveryCode: encodeFirestoreValue(params.sealedRecoveryCode),
      authorizationExpiresAt: encodeFirestoreValue(params.authorizationExpiresAt),
      codeIssuedAt: encodeFirestoreValue(params.codeIssuedAt),
      codeAttempts: encodeFirestoreValue(0),
      authorizedByUid: encodeFirestoreValue(params.authorizedByUid),
      ...(params.meetingLocation
        ? { meetingLocation: encodeFirestoreValue(params.meetingLocation.slice(0, 180)) }
        : existingRecovery?.meetingLocation
          ? { meetingLocation: encodeFirestoreValue(existingRecovery.meetingLocation) }
          : {}),
      ...(params.scheduledFor
        ? { scheduledFor: encodeFirestoreValue(params.scheduledFor.slice(0, 40)) }
        : {}),
      ...(params.notes
        ? { notes: encodeFirestoreValue(params.notes.slice(0, 500)) }
        : {}),
      ...(existingRecovery
        ? { createdAt: { timestampValue: existingRecovery.createdAt } }
        : {}),
    };

    const recoveryWrite: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('recoveries', params.recoveryId),
        fields: recoveryFields,
      },
      currentDocument: writePrecondition(existingRecovery),
      updateTransforms: existingRecovery
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    try {
      await this.client.commitWrites(
        [lockWrite, claimWrite, matchWrite, recoveryWrite],
        idToken,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already exists|ALREADY_EXISTS|FAILED_PRECONDITION/i.test(msg)) {
        throw new AppHttpError(
          409,
          'FOUND_ITEM_ALREADY_CLAIMED',
          'This found item has already been approved for another claimant.',
        );
      }
      throw err;
    }

    const saved = await this.getRecoveryById(params.recoveryId, idToken, params.actor);
    if (!saved) throw new Error('Authorized recovery could not be reloaded.');
    return saved;
  }

  public async updateRecoveryRecord(
    recovery: Partial<StoredRecoveryDocument> & { id: string; status: HandoverStatus },
    idToken: string,
    actor?: AuthenticatedActor,
    snapshot?: StoredRecoveryDocument,
  ): Promise<HandoverRecord> {
    const existing = snapshot ?? await this.getStoredRecoveryRaw(recovery.id, idToken);
    if (!existing) {
      throw new AppHttpError(404, 'NOT_FOUND', 'Handover record not found.');
    }

    const mergedCodeHash = recovery.authorizationCodeHash ?? existing.authorizationCodeHash;
    const mergedSealedCode = recovery.sealedRecoveryCode ?? existing.sealedRecoveryCode;
    const mergedExpiresAt = recovery.authorizationExpiresAt ?? existing.authorizationExpiresAt;
    const mergedIssuedAt = recovery.codeIssuedAt ?? existing.codeIssuedAt;
    const mergedVerifiedAt = recovery.codeVerifiedAt ?? existing.codeVerifiedAt;
    const mergedUsedAt = recovery.codeUsedAt ?? existing.codeUsedAt;
    const mergedAttempts =
      typeof recovery.codeAttempts === 'number'
        ? recovery.codeAttempts
        : existing.codeAttempts;
    const mergedLockedUntil =
      recovery.codeLockedUntil !== undefined
        ? recovery.codeLockedUntil
        : existing.codeLockedUntil;
    const mergedRevokedAt = recovery.revokedAt ?? existing.revokedAt;
    const mergedFinderAt = recovery.confirmedByFinderAt ?? existing.confirmedByFinderAt;
    const mergedOwnerAt = recovery.confirmedByOwnerAt ?? existing.confirmedByOwnerAt;
    const mergedLocation = recovery.meetingLocation ?? existing.meetingLocation;
    const mergedScheduledFor = recovery.scheduledFor ?? existing.scheduledFor;
    const mergedNotes = recovery.notes ?? existing.notes;
    const mergedAuthorizedBy = recovery.authorizedByUid ?? existing.authorizedByUid;

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(existing.id),
      matchId: encodeFirestoreValue(existing.matchId),
      claimId: encodeFirestoreValue(existing.claimId),
      ownerUid: encodeFirestoreValue(existing.ownerUid),
      finderUid: encodeFirestoreValue(existing.finderUid),
      status: encodeFirestoreValue(recovery.status),
      ...(mergedCodeHash
        ? { authorizationCodeHash: encodeFirestoreValue(mergedCodeHash) }
        : {}),
      ...(mergedSealedCode
        ? { sealedRecoveryCode: encodeFirestoreValue(mergedSealedCode) }
        : {}),
      ...(mergedExpiresAt
        ? { authorizationExpiresAt: encodeFirestoreValue(mergedExpiresAt.slice(0, 40)) }
        : {}),
      ...(mergedIssuedAt
        ? { codeIssuedAt: encodeFirestoreValue(mergedIssuedAt.slice(0, 40)) }
        : {}),
      ...(mergedVerifiedAt
        ? { codeVerifiedAt: encodeFirestoreValue(mergedVerifiedAt.slice(0, 40)) }
        : {}),
      ...(mergedUsedAt
        ? { codeUsedAt: encodeFirestoreValue(mergedUsedAt.slice(0, 40)) }
        : {}),
      ...(typeof mergedAttempts === 'number'
        ? { codeAttempts: encodeFirestoreValue(Math.max(0, Math.min(10, mergedAttempts))) }
        : {}),
      ...(mergedLockedUntil
        ? { codeLockedUntil: encodeFirestoreValue(mergedLockedUntil.slice(0, 40)) }
        : {}),
      ...(mergedRevokedAt
        ? { revokedAt: encodeFirestoreValue(mergedRevokedAt.slice(0, 40)) }
        : {}),
      ...(mergedAuthorizedBy
        ? { authorizedByUid: encodeFirestoreValue(mergedAuthorizedBy) }
        : {}),
      ...(mergedFinderAt
        ? { confirmedByFinderAt: encodeFirestoreValue(mergedFinderAt.slice(0, 40)) }
        : {}),
      ...(mergedOwnerAt
        ? { confirmedByOwnerAt: encodeFirestoreValue(mergedOwnerAt.slice(0, 40)) }
        : {}),
      ...(mergedLocation
        ? { meetingLocation: encodeFirestoreValue(mergedLocation.slice(0, 180)) }
        : {}),
      ...(mergedScheduledFor
        ? { scheduledFor: encodeFirestoreValue(mergedScheduledFor.slice(0, 40)) }
        : {}),
      ...(mergedNotes
        ? { notes: encodeFirestoreValue(mergedNotes.slice(0, 500)) }
        : {}),
      createdAt: { timestampValue: existing.createdAt },
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('recoveries', recovery.id),
        fields,
      },
      currentDocument: writePrecondition(existing),
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    try {
      await this.client.commitWrites([write], idToken);
    } catch (error) {
      if (error instanceof FirestoreRestError && ['FAILED_PRECONDITION', 'ABORTED'].includes(error.firestoreStatus)) {
        throw new AppHttpError(409, 'RECOVERY_CHANGED', 'This handover changed. Refresh before trying again.');
      }
      throw error;
    }
    const updated = await this.getRecoveryById(recovery.id, idToken, actor);
    if (!updated) throw new Error('Updated recovery could not be reloaded.');
    return updated;
  }

  public async listRecoveriesForActor(
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<HandoverRecord[]> {
    let raw: StoredRecoveryDocument[] = [];
    if (actor.role === 'admin') {
      raw = await this.client.runQuery<StoredRecoveryDocument>(
        'recoveries',
        idToken,
        { limit: 50 },
      );
    } else {
      const [asOwner, asFinder] = await Promise.all([
        this.client.runQuery<StoredRecoveryDocument>('recoveries', idToken, {
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(actor.uid),
            },
          },
          limit: 25,
        }),
        this.client.runQuery<StoredRecoveryDocument>('recoveries', idToken, {
          where: {
            fieldFilter: {
              field: { fieldPath: 'finderUid' },
              op: 'EQUAL',
              value: encodeFirestoreValue(actor.uid),
            },
          },
          limit: 25,
        }),
      ]);
      const deduped = new Map<string, StoredRecoveryDocument>();
      for (const item of [...asOwner, ...asFinder]) {
        deduped.set(item.id, item);
      }
      raw = Array.from(deduped.values());
    }
    return raw.map((doc) => mapStoredRecoveryToDomain(doc, actor));
  }

  public async getClarificationThread(
    reportId: string,
    idToken: string,
  ): Promise<ClarificationThread | null> {
    return this.client.getDocument<ClarificationThread>(
      'clarifications',
      reportId,
      idToken,
    );
  }

  public async upsertClarificationThread(
    thread: Omit<ClarificationThread, 'id' | 'createdAt' | 'updatedAt'>,
    idToken: string,
  ): Promise<ClarificationThread> {
    const existing = await this.getClarificationThread(thread.reportId, idToken).catch(
      () => null,
    );

    const fields: FirestoreRestWrite['update']['fields'] = {
      id: encodeFirestoreValue(thread.reportId),
      reportId: encodeFirestoreValue(thread.reportId),
      ownerUid: encodeFirestoreValue(thread.ownerUid),
      status: encodeFirestoreValue(thread.status),
      round: encodeFirestoreValue(Math.max(1, Math.min(5, Math.round(thread.round)))),
      questions: encodeFirestoreValue(thread.questions.slice(0, 3)),
      reasonSummary: encodeFirestoreValue(thread.reasonSummary.slice(0, 300)),
      candidateMatchIds: encodeFirestoreValue(thread.candidateMatchIds.slice(0, 5)),
      mediaIds: encodeFirestoreValue(thread.mediaIds.slice(0, 3)),
      ...(thread.textAnswer
        ? { textAnswer: encodeFirestoreValue(thread.textAnswer.slice(0, 800)) }
        : {}),
      ...(typeof thread.dontRemember === 'boolean'
        ? { dontRemember: encodeFirestoreValue(thread.dontRemember) }
        : {}),
      ...(thread.answeredAt
        ? { answeredAt: encodeFirestoreValue(thread.answeredAt.slice(0, 40)) }
        : {}),
      ...(existing ? { createdAt: { timestampValue: existing.createdAt } } : {}),
    };

    const write: FirestoreRestWrite = {
      update: {
        name: this.client.documentPath('clarifications', thread.reportId),
        fields,
      },
      currentDocument: { exists: Boolean(existing) },
      updateTransforms: existing
        ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
        : [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
    };

    await this.client.commitWrites([write], idToken);
    const saved = await this.getClarificationThread(thread.reportId, idToken);
    if (!saved) throw new Error('ClarificationThread could not be reloaded.');
    return saved;
  }

  public async markReportsRecovered(
    params: {
      lostReportId: string;
      foundReportId: string;
      recoveryId: string;
      ownerUid: string;
      finderUid: string;
    },
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<void> {
    const writes: FirestoreRestWrite[] = [];
    const pairs: Array<{ reportId: string; reportType: ReportType; ownerUid: string }> = [
      { reportId: params.lostReportId, reportType: 'lost', ownerUid: params.ownerUid },
      { reportId: params.foundReportId, reportType: 'found', ownerUid: params.finderUid },
    ];

    for (const item of pairs) {
      const existingMarker = await this.client
        .getDocument<StoredRecoveredItemDocument>(
          'recoveredItems',
          item.reportId,
          idToken,
        )
        .catch(() => null);
      if (!existingMarker) {
        writes.push({
          update: {
            name: this.client.documentPath('recoveredItems', item.reportId),
            fields: {
              id: encodeFirestoreValue(item.reportId),
              reportId: encodeFirestoreValue(item.reportId),
              reportType: encodeFirestoreValue(item.reportType),
              recoveryId: encodeFirestoreValue(params.recoveryId),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      }
    }

    if (writes.length > 0) {
      await this.client.commitWrites(writes, idToken);
    }

    // Update caller's own report & matchingProfile status to 'reunited' (or both if admin)
    for (const item of pairs) {
      if (actor.role === 'admin' || actor.uid === item.ownerUid) {
        await this.updateReportStatusForOwner(
          item.reportId,
          'reunited',
          idToken,
        ).catch(() => undefined);
        const profile = await this.getMatchingProfileByReportId(
          item.reportId,
          idToken,
        ).catch(() => null);
        if (profile && profile.reportStatus !== 'reunited') {
          await this.upsertMatchingProfile(
            { ...profile, reportStatus: 'reunited' },
            idToken,
          ).catch(() => undefined);
        }
      }
    }
  }

  public async closeCompetingClaimsAndMatchesOnRecovery(
    params: {
      foundReportId: string;
      winningMatchId: string;
      winningClaimId: string;
    },
    idToken: string,
  ): Promise<void> {
    const [claims, matches] = await Promise.all([
      this.listClaimsByFoundReportId(params.foundReportId, idToken).catch(() => []),
      this.findMatchesByFoundReportId(params.foundReportId, idToken).catch(() => []),
    ]);

    for (const claim of claims) {
      if (
        claim.id !== params.winningClaimId &&
        claim.status !== 'cancelled' &&
        claim.status !== 'rejected' &&
        claim.status !== 'expired'
      ) {
        await this.updateClaim(
          {
            ...claim,
            status: 'cancelled',
            reviewerNotes: 'Closed because this item was reunited with its verified owner.',
          },
          idToken,
        ).catch(() => undefined);
      }
    }

    for (const match of matches) {
      if (
        match.id !== params.winningMatchId &&
        match.status !== 'reunited' &&
        match.status !== 'rejected'
      ) {
        await this.updateMatchStatus(match.id, 'rejected', idToken).catch(
          () => undefined,
        );
      }
    }
  }
}
