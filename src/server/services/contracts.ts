import type { UserRole } from '../../shared/constants/domain.ts';
import type {
  HandoverRecord,
  Investigation,
  MatchCandidate,
  NotificationItem,
  Report,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import type {
  ConfirmHandoverCodeInput,
  CreateReportInput,
  ScheduleHandoverInput,
  SubmitVerificationAnswersInput,
} from '../../validation/index.ts';

export interface AuthenticatedActor {
  uid: string;
  email?: string;
  emailVerified: boolean;
  role: UserRole;
}

export interface ReportService {
  submitReport(actor: AuthenticatedActor, input: CreateReportInput): Promise<{
    report: Report;
    investigation: Investigation;
  }>;
  getReportForActor(actor: AuthenticatedActor, reportId: string): Promise<Report>;
}

export interface InvestigationOrchestrator {
  runForReport(reportId: string): Promise<Investigation>;
  listCandidatesForReport(
    actor: AuthenticatedActor,
    reportId: string,
  ): Promise<MatchCandidate[]>;
}

export interface VerificationService {
  initiateChallenge(
    actor: AuthenticatedActor,
    matchCandidateId: string,
  ): Promise<VerificationChallenge>;
  submitAnswers(
    actor: AuthenticatedActor,
    input: SubmitVerificationAnswersInput,
  ): Promise<VerificationChallenge>;
}

export interface HandoverService {
  scheduleHandover(
    actor: AuthenticatedActor,
    input: ScheduleHandoverInput,
  ): Promise<{ handover: HandoverRecord; plainAuthorizationCodeOnce: string }>;
  confirmHandover(
    actor: AuthenticatedActor,
    input: ConfirmHandoverCodeInput,
  ): Promise<HandoverRecord>;
}

export interface NotificationService {
  listUserNotifications(actor: AuthenticatedActor): Promise<NotificationItem[]>;
  markAsRead(actor: AuthenticatedActor, notificationId: string): Promise<void>;
}
