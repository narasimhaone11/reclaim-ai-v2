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
  UserRole,
  VerificationStatus,
} from '../constants/domain.ts';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface GeoLocationHint {
  campusZone?: CampusZone;
  venueLabel: string;
  cityOrArea: string;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
}

export interface PrivateMediaRef {
  mediaId: string;
  storageKey: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  byteSize: number;
  uploadedByUid: string;
  createdAt: string;
}

export interface StructuredItemAttributes {
  brand?: string;
  model?: string;
  primaryColors?: string[];
  secondaryColors?: string[];
  materials?: string[];
  shapeAndSize?: string;
  physicalCondition?: string;
  distinctiveFeatures?: string[];
}

export interface MediaAnalysisResult {
  mediaId: string;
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
  cached: boolean;
  analyzedAt: string;
}

export interface MatchingProfileRecord {
  id: string;
  reportId: string;
  reportType: ReportType;
  reporterUid: string;
  reportStatus: ReportStatus;
  itemName: string;
  canonicalCategory: ItemCategory;
  brand: string;
  model: string;
  primaryColors: string[];
  materials: string[];
  shapeAndSize: string;
  physicalCondition: string;
  visibleFeatures: string[];
  extractedSummary: string;
  zeroPhotoMode: boolean;
  hasPhoto: boolean;
  campusZone: CampusZone;
  venueLabel: string;
  occurredAt: string;
  storageLocation?: string;
  createdAt: string;
  updatedAt: string;
}

export type EvidenceProvenance = 'visual' | 'textual' | 'inferred';

export interface ExtractedAttribute {
  key: string;
  value: string;
  confidence: number;
  provenance: EvidenceProvenance;
}

export interface EvidenceProfile {
  reportId: string;
  modelUsed: string;
  canonicalCategory: ItemCategory;
  itemName: string;
  brandCandidates: string[];
  modelCandidates: string[];
  primaryColors: string[];
  materials: string[];
  distinctiveMarkers: string[];
  extractedTextCues: string[];
  attributes: ExtractedAttribute[];
  coverageScore: number;
  missingCriticalSignals: string[];
  zeroPhotoMode: boolean;
  extractedAt: string;
}

export interface Report {
  id: string;
  type: ReportType;
  status: ReportStatus;
  reporterUid: string;
  title: string;
  description: string;
  categoryHint: ItemCategory;
  occurredAt: string;
  occurredWindowEndAt?: string;
  location: GeoLocationHint;
  storageLocation?: string;
  structuredAttributes?: StructuredItemAttributes;
  privateMediaIds: string[];
  zeroPhotoReport: boolean;
  hasConfidentialEvidence: boolean;
  evidenceProfileId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConfidentialClueInput {
  promptHint: string;
  secretDetail: string;
}

export interface ConfidentialEvidenceRecord {
  id: string;
  reportId: string;
  ownerUid: string;
  clues: ConfidentialClueInput[];
  createdAt: string;
  updatedAt: string;
}

export interface MatchScoreBreakdown {
  visual: number;
  semantic: number;
  spatial: number;
  temporal: number;
  distinctive: number;
  overall: number;
  coverageScore: number;
}

export type ContradictionSeverity = 'minor' | 'major' | 'disqualifying';

export interface ContradictionFlag {
  id: string;
  dimension: 'visual' | 'semantic' | 'spatial' | 'temporal' | 'distinctive';
  severity: ContradictionSeverity;
  summary: string;
  lostEvidence: string;
  foundEvidence: string;
}

export interface MatchItemSummary {
  title: string;
  venueLabel: string;
  campusZone?: string;
  occurredAt: string;
  hasPhoto: boolean;
  categoryHint: ItemCategory;
  storageLocation?: string;
}

export interface MatchCandidate {
  id: string;
  investigationId: string;
  lostReportId: string;
  foundReportId: string;
  ownerUid?: string;
  finderUid?: string;
  status: MatchStatus;
  confidenceLevel?: MatchConfidenceLevel;
  scores: MatchScoreBreakdown;
  contradictions: ContradictionFlag[];
  supportingSignals: string[];
  missingEvidenceNotes: string[];
  explainableSummary: string;
  lostSummary?: MatchItemSummary;
  foundSummary?: MatchItemSummary;
  authorizedPhotoMediaIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Investigation {
  id: string;
  triggerReportId: string;
  triggerReportType: ReportType;
  status: InvestigationStatus;
  caseState?: CaseState;
  eventType?: DomainEventType;
  idempotencyKey?: string;
  clarificationRound?: number;
  reportVersion?: string;
  candidatesEvaluated: number;
  topMatchScore: number | null;
  startedAt: string;
  completedAt?: string;
  errorMessage?: string;
  attemptCount?: number;
}

export interface VerificationQuestion {
  questionId: string;
  prompt: string;
  targetAspect: string;
}

export interface VerificationAnswerSubmission {
  questionId: string;
  answer: string;
  dontRemember?: boolean;
  mediaIds?: string[];
}

export interface VerificationChallenge {
  id: string;
  matchCandidateId: string;
  lostReportId: string;
  foundReportId: string;
  claimantUid: string;
  responderUid?: string;
  status: VerificationStatus;
  questions: VerificationQuestion[];
  currentStepIndex: number;
  submittedAnswers: Array<{
    questionId: string;
    answer: string;
    dontRemember: boolean;
  }>;
  evidenceMediaIds: string[];
  attemptCount: number;
  maxAttempts: number;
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

export interface HandoverRecord {
  id: string;
  matchCandidateId: string;
  claimId?: string;
  ownerUid: string;
  finderUid: string;
  status: HandoverStatus;
  /** Only populated server-side for the authorized ownerUid when active; never sent to finders. */
  recoveryCode?: string;
  authorizationExpiresAt?: string;
  codeIssuedAt?: string;
  codeVerifiedAt?: string;
  codeUsedAt?: string;
  codeAttempts?: number;
  codeLockedUntil?: string;
  revokedAt?: string;
  meetingLocation?: string;
  scheduledFor?: string;
  authorizedByUid?: string;
  confirmedByFinderAt?: string;
  confirmedByOwnerAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type NotificationKind =
  | 'investigation_completed'
  | 'match_found'
  | 'additional_evidence_required'
  | 'verification_required'
  | 'verification_submitted'
  | 'verification_result'
  | 'claim_escalated'
  | 'handover_authorized'
  | 'handover_completed'
  | 'admin_notice';

export type NotificationNavigationTarget =
  | 'home'
  | 'reports'
  | 'matches'
  | 'notifications'
  | 'profile'
  | 'admin';

export interface NotificationItem {
  id: string;
  recipientUid: string;
  kind: NotificationKind;
  title: string;
  message: string;
  relatedEntityId?: string;
  navigationTarget?: NotificationNavigationTarget;
  dedupKey?: string;
  read: boolean;
  createdAt: string;
}

export interface AgentActivityLog {
  id: string;
  investigationId: string;
  reportId?: string;
  agent: AgentName;
  action: string;
  modelUsed?: string;
  durationMs: number;
  summary: string;
  outcome?: string;
  inputRefs: string[];
  outputSummary: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface ClarificationThread {
  id: string;
  reportId: string;
  ownerUid: string;
  status: 'awaiting_response' | 'answered' | 'skipped' | 'resolved';
  round: number;
  questions: string[];
  reasonSummary: string;
  candidateMatchIds: string[];
  textAnswer?: string;
  mediaIds: string[];
  dontRemember?: boolean;
  answeredAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReportInvestigationView {
  reportId: string;
  caseState: CaseState;
  job: Investigation | null;
  events: AgentActivityLog[];
  clarification: ClarificationThread | null;
  activeMatchCount: number;
}
