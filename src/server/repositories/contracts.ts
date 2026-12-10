import type { ReportStatus, ReportType } from '../../shared/constants/domain.ts';
import type {
  AgentActivityLog,
  ConfidentialEvidenceRecord,
  EvidenceProfile,
  HandoverRecord,
  Investigation,
  MatchCandidate,
  NotificationItem,
  PrivateMediaRef,
  Report,
  UserProfile,
  VerificationChallenge,
} from '../../shared/types/domain.ts';

export interface ReportRepository {
  create(report: Report): Promise<Report>;
  getById(reportId: string): Promise<Report | null>;
  listByReporter(uid: string, limit?: number): Promise<Report[]>;
  listActiveOpposing(type: ReportType, limit?: number): Promise<Report[]>;
  updateStatus(reportId: string, status: ReportStatus, evidenceProfileId?: string): Promise<void>;
}

export interface EvidenceProfileRepository {
  save(profile: EvidenceProfile): Promise<EvidenceProfile>;
  getByReportId(reportId: string): Promise<EvidenceProfile | null>;
}

export interface ConfidentialEvidenceRepository {
  save(record: ConfidentialEvidenceRecord): Promise<ConfidentialEvidenceRecord>;
  getByReportIdForAuthorizedWorkflow(reportId: string): Promise<ConfidentialEvidenceRecord | null>;
}

export interface InvestigationRepository {
  create(investigation: Investigation): Promise<Investigation>;
  update(investigationId: string, patch: Partial<Investigation>): Promise<void>;
  getById(investigationId: string): Promise<Investigation | null>;
}

export interface MatchCandidateRepository {
  save(candidate: MatchCandidate): Promise<MatchCandidate>;
  getById(candidateId: string): Promise<MatchCandidate | null>;
  listByInvestigation(investigationId: string): Promise<MatchCandidate[]>;
}

export interface VerificationRepository {
  create(challenge: VerificationChallenge): Promise<VerificationChallenge>;
  getById(challengeId: string): Promise<VerificationChallenge | null>;
  update(challengeId: string, patch: Partial<VerificationChallenge>): Promise<void>;
}

export interface HandoverRepository {
  create(record: HandoverRecord): Promise<HandoverRecord>;
  getById(handoverId: string): Promise<HandoverRecord | null>;
  update(handoverId: string, patch: Partial<HandoverRecord>): Promise<void>;
}

export interface NotificationRepository {
  create(notification: NotificationItem): Promise<NotificationItem>;
  listByUser(uid: string, limit?: number): Promise<NotificationItem[]>;
  markRead(notificationId: string, uid: string): Promise<void>;
}

export interface ActivityLogRepository {
  append(entry: AgentActivityLog): Promise<AgentActivityLog>;
  listByInvestigation(investigationId: string, limit?: number): Promise<AgentActivityLog[]>;
}

export interface UserProfileRepository {
  getByUid(uid: string): Promise<UserProfile | null>;
  upsert(profile: UserProfile): Promise<UserProfile>;
}

export interface PrivateMediaStorage {
  storePrivateImage(
    ownerUid: string,
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
    buffer: Buffer,
  ): Promise<PrivateMediaRef>;
  readPrivateImage(mediaRef: PrivateMediaRef): Promise<Buffer>;
}
