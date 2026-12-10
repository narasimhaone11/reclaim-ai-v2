export const USER_ROLES = {
  MEMBER: 'member',
  OWNER: 'owner',
  FINDER: 'finder',
  ADMIN: 'admin',
} as const;

export type UserRole = (typeof USER_ROLES)[keyof typeof USER_ROLES];

export const REPORT_TYPES = {
  LOST: 'lost',
  FOUND: 'found',
} as const;

export type ReportType = (typeof REPORT_TYPES)[keyof typeof REPORT_TYPES];

export const REPORT_STATUSES = {
  OPEN: 'open',
  INVESTIGATING: 'investigating',
  MATCHED: 'matched',
  VERIFICATION_PENDING: 'verification_pending',
  UNDER_REVIEW: 'under_review',
  VERIFIED: 'verified',
  HANDOVER_SCHEDULED: 'handover_scheduled',
  REUNITED: 'reunited',
  CLOSED: 'closed',
} as const;

export type ReportStatus = (typeof REPORT_STATUSES)[keyof typeof REPORT_STATUSES];

export const ITEM_CATEGORIES = {
  ELECTRONICS: 'electronics',
  ACCESSORIES: 'accessories',
  DOCUMENTS_ID: 'documents_id',
  KEYS: 'keys',
  BAGS_LUGGAGE: 'bags_luggage',
  CLOTHING: 'clothing',
  JEWELRY_WATCHES: 'jewelry_watches',
  MEDICAL_ASSISTIVE: 'medical_assistive',
  OTHER: 'other',
} as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[keyof typeof ITEM_CATEGORIES];

export const INVESTIGATION_STATUSES = {
  PENDING: 'pending',
  ANALYZING: 'analyzing',
  SEARCHING: 'searching',
  MATCH_IDENTIFIED: 'match_identified',
  AWAITING_EVIDENCE: 'awaiting_evidence',
  VERIFYING: 'verifying',
  UNDER_REVIEW: 'under_review',
  HANDOVER_AUTHORIZED: 'handover_authorized',
  RECOVERED: 'recovered',
  CLOSED: 'closed',
  NO_MATCH_YET: 'no_match_yet',
  RETRY_REQUIRED: 'retry_required',
  QUEUED: 'queued',
  EXTRACTING: 'extracting',
  MATCHING: 'matching',
  AUDITING: 'auditing',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;

export type InvestigationStatus =
  (typeof INVESTIGATION_STATUSES)[keyof typeof INVESTIGATION_STATUSES];

export const CASE_STATES = {
  OPEN: 'OPEN',
  ANALYZING: 'ANALYZING',
  SEARCHING: 'SEARCHING',
  POTENTIAL_MATCH: 'POTENTIAL_MATCH',
  AWAITING_EVIDENCE: 'AWAITING_EVIDENCE',
  VERIFYING: 'VERIFYING',
  UNDER_REVIEW: 'UNDER_REVIEW',
  HANDOVER_AUTHORIZED: 'HANDOVER_AUTHORIZED',
  RECOVERED: 'RECOVERED',
  CLOSED: 'CLOSED',
} as const;

export type CaseState = (typeof CASE_STATES)[keyof typeof CASE_STATES];

export const DOMAIN_EVENTS = {
  REPORT_CREATED: 'REPORT_CREATED',
  REPORT_UPDATED: 'REPORT_UPDATED',
  EVIDENCE_ADDED: 'EVIDENCE_ADDED',
  ANALYSIS_COMPLETED: 'ANALYSIS_COMPLETED',
  MATCH_IDENTIFIED: 'MATCH_IDENTIFIED',
  ADDITIONAL_EVIDENCE_REQUIRED: 'ADDITIONAL_EVIDENCE_REQUIRED',
  VERIFICATION_REQUESTED: 'VERIFICATION_REQUESTED',
  CLAIM_SUBMITTED: 'CLAIM_SUBMITTED',
  CLAIM_REVIEWED: 'CLAIM_REVIEWED',
  HANDOVER_AUTHORIZED: 'HANDOVER_AUTHORIZED',
  ITEM_RECOVERED: 'ITEM_RECOVERED',
  INVESTIGATION_FAILED: 'INVESTIGATION_FAILED',
} as const;

export type DomainEventType = (typeof DOMAIN_EVENTS)[keyof typeof DOMAIN_EVENTS];

export const INVESTIGATION_ACTIONS = {
  CONTINUE_SEARCHING: 'continue_searching',
  REQUEST_ADDITIONAL_DETAILS: 'request_additional_details',
  REQUEST_PHOTO: 'request_photo',
  NOTIFY_OWNER: 'notify_owner',
  INITIATE_VERIFICATION: 'initiate_verification',
  ESCALATE_HUMAN_REVIEW: 'escalate_human_review',
  REJECT_CANDIDATE: 'reject_candidate',
} as const;

export type InvestigationAction =
  (typeof INVESTIGATION_ACTIONS)[keyof typeof INVESTIGATION_ACTIONS];

export const MATCH_CONFIDENCE_LEVELS = {
  STRONG: 'strong_match',
  POSSIBLE: 'possible_match',
  WEAK: 'weak_match',
} as const;

export type MatchConfidenceLevel =
  (typeof MATCH_CONFIDENCE_LEVELS)[keyof typeof MATCH_CONFIDENCE_LEVELS];

export const MATCH_STATUSES = {
  CANDIDATE: 'candidate',
  UNDER_REVIEW: 'under_review',
  CONTRADICTION_FLAGGED: 'contradiction_flagged',
  VERIFICATION_REQUESTED: 'verification_requested',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
  REUNITED: 'reunited',
} as const;

export type MatchStatus = (typeof MATCH_STATUSES)[keyof typeof MATCH_STATUSES];

export const VERIFICATION_STATUSES = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  AWAITING_REVIEW: 'awaiting_review',
  ADDITIONAL_EVIDENCE_REQUIRED: 'additional_evidence_required',
  PASSED: 'passed',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  FAILED: 'failed',
  LOCKED: 'locked',
  ESCALATED: 'escalated',
  ADMIN_OVERRIDE: 'admin_override',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
} as const;

export type VerificationStatus =
  (typeof VERIFICATION_STATUSES)[keyof typeof VERIFICATION_STATUSES];

export const CLAIM_ASSESSMENT_OUTCOMES = {
  STRONG_SUPPORTING: 'strong_supporting_evidence',
  PARTIAL_SUPPORTING: 'partial_supporting_evidence',
  INSUFFICIENT: 'insufficient_evidence',
  CONTRADICTORY: 'contradictory_evidence',
  MANUAL_REVIEW_REQUIRED: 'manual_review_required',
} as const;

export type ClaimAssessmentOutcome =
  (typeof CLAIM_ASSESSMENT_OUTCOMES)[keyof typeof CLAIM_ASSESSMENT_OUTCOMES];

export const REVIEW_RECOMMENDED_ACTIONS = {
  APPROVE_READY: 'approve_ready',
  REQUEST_ADDITIONAL_EVIDENCE: 'request_additional_evidence',
  MANUAL_REVIEW: 'manual_review',
  REJECT_RECOMMENDED: 'reject_recommended',
} as const;

export type ReviewRecommendedAction =
  (typeof REVIEW_RECOMMENDED_ACTIONS)[keyof typeof REVIEW_RECOMMENDED_ACTIONS];

export const HANDOVER_STATUSES = {
  PENDING_AUTHORIZATION: 'pending_authorization',
  AUTHORIZED: 'authorized',
  HANDOVER_PENDING_CONFIRMATION: 'handover_pending_confirmation',
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  DISPUTED: 'disputed',
} as const;

export type HandoverStatus =
  (typeof HANDOVER_STATUSES)[keyof typeof HANDOVER_STATUSES];

export const AGENT_NAMES = {
  MULTIMODAL_EXTRACTOR: 'multimodal_extractor',
  MATCH_INVESTIGATOR: 'match_investigator',
  CONTRADICTION_AUDITOR: 'contradiction_auditor',
  ADAPTIVE_VERIFIER: 'adaptive_verifier',
  HANDOVER_COORDINATOR: 'handover_coordinator',
  EVIDENCE_AGENT: 'evidence_agent',
  MATCHING_AGENT: 'matching_agent',
  INVESTIGATION_AGENT: 'investigation_agent',
  VERIFICATION_AGENT: 'verification_agent',
  NOTIFICATION_AGENT: 'notification_agent',
  RECOVERY_AGENT: 'recovery_agent',
  ORCHESTRATOR: 'orchestrator',
} as const;

export type AgentName = (typeof AGENT_NAMES)[keyof typeof AGENT_NAMES];

export const CAMPUS_ZONES = [
  'Library',
  'Cafeteria',
  'Academic Block',
  'Laboratory',
  'Hostel',
  'Auditorium',
  'Sports Ground',
  'Parking',
  'Security Office',
  'Other',
] as const;

export type CampusZone = (typeof CAMPUS_ZONES)[number];

export const VALIDATION_LIMITS = {
  TITLE_MIN: 3,
  TITLE_MAX: 120,
  DESCRIPTION_MIN: 15,
  DESCRIPTION_MAX: 3000,
  VENUE_MIN: 2,
  VENUE_MAX: 180,
  STORAGE_LOCATION_MAX: 180,
  CONFIDENTIAL_CLUE_MIN: 5,
  CONFIDENTIAL_CLUE_MAX: 1000,
  MAX_CONFIDENTIAL_CLUES: 5,
  MAX_PHOTOS_PER_REPORT: 5,
  MAX_REPORT_UI_PHOTOS: 3,
  MAX_PHOTO_BYTES: 5 * 1024 * 1024,
  MAX_PRIVATE_MEDIA_DECODED_BYTES: 192 * 1024,
  MAX_PRIVATE_MEDIA_BASE64_LENGTH: 262_144,
  VERIFICATION_ANSWER_MIN: 1,
  VERIFICATION_ANSWER_MAX: 500,
  MAX_VERIFICATION_ATTEMPTS: 3,
  MAX_RECOVERY_CODE_ATTEMPTS: 5,
  RECOVERY_CODE_TTL_MS: 24 * 60 * 60 * 1000,
  RECOVERY_CODE_LOCK_MS: 15 * 60 * 1000,
  VERIFICATION_COOLDOWN_BASE_MS: 15 * 1000,
  HANDOVER_NOTES_MAX: 500,
} as const;
