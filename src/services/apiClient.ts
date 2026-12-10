import type { AuthSessionData } from '../server/routes/auth.routes.ts';
import type { StoredPrivateEvidenceDocument } from '../server/repositories/firestorePersistence.ts';
import { fetchApi, fetchApiJson } from './apiResponse.ts';
import type {
  AgentActivityLog,
  ClarificationThread,
  HandoverRecord,
  Investigation,
  MatchCandidate,
  MediaAnalysisResult,
  NotificationItem,
  Report,
  ReportInvestigationView,
  VerificationAnswerSubmission,
  VerificationChallenge,
} from '../shared/types/domain.ts';
import type { UploadPrivateMediaInput } from '../validation/media.schema.ts';
import type {
  ClarifyReportInput,
  CreateReportInput,
  UpdateReportInput,
} from '../validation/report.schema.ts';

async function requestJson<T>(
  path: string,
  idToken: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  headers.set('Authorization', `Bearer ${idToken}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetchApiJson<T>(path, { ...options, headers });
}

export function fetchAuthSession(
  idToken: string,
  displayName?: string,
): Promise<AuthSessionData> {
  return requestJson<AuthSessionData>('/api/v1/auth/me', idToken, {
    method: 'GET',
    headers: displayName ? { 'X-User-Display-Name': displayName } : undefined,
  });
}

export function uploadPrivateMedia(
  idToken: string,
  input: UploadPrivateMediaInput,
): Promise<{ mediaId: string; mimeType: string; byteSize: number }> {
  return requestJson<{ mediaId: string; mimeType: string; byteSize: number }>(
    '/api/v1/media',
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export function analyzeUploadedMedia(
  idToken: string,
  mediaIds: string[],
  hintText?: string,
): Promise<{
  analysis: MediaAnalysisResult | null;
  fallbackRequired: boolean;
  message: string;
}> {
  return requestJson<{
    analysis: MediaAnalysisResult | null;
    fallbackRequired: boolean;
    message: string;
  }>('/api/v1/ai/analyze-media', idToken, {
    method: 'POST',
    body: JSON.stringify({ mediaIds, ...(hintText ? { hintText } : {}) }),
  });
}

export async function fetchPrivateMediaBlobUrl(
  idToken: string,
  mediaId: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetchApi(`/api/v1/media/${encodeURIComponent(mediaId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal,
  });
  if (!response.ok) {
    throw new Error(`Unable to load private image (${response.status})`);
  }
  const mimeType = response.headers.get('content-type')?.split(';', 1)[0].toLowerCase();
  if (!mimeType || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    throw new Error('The server did not return a supported image.');
  }
  const blob = await response.blob();
  if (blob.size === 0) throw new Error('The server returned an empty image.');
  return URL.createObjectURL(blob);
}

export function createReport(
  idToken: string,
  input: CreateReportInput,
  idempotencyKey: string,
): Promise<{
  report: Report;
  privateEvidenceId: string | null;
  investigationStatus?: string;
  investigationId?: string;
}> {
  return requestJson<{
    report: Report;
    privateEvidenceId: string | null;
    investigationStatus?: string;
    investigationId?: string;
  }>('/api/v1/reports', idToken, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  });
}

export function updateReport(
  idToken: string,
  reportId: string,
  input: UpdateReportInput,
): Promise<{ report: Report; investigationStatus?: string }> {
  return requestJson<{ report: Report; investigationStatus?: string }>(
    `/api/v1/reports/${encodeURIComponent(reportId)}`,
    idToken,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
}

export function closeReport(
  idToken: string,
  reportId: string,
): Promise<{ report: Report }> {
  return requestJson<{ report: Report }>(
    `/api/v1/reports/${encodeURIComponent(reportId)}/close`,
    idToken,
    {
      method: 'POST',
    },
  );
}

export function fetchUserReports(idToken: string): Promise<{ reports: Report[] }> {
  return requestJson<{ reports: Report[] }>('/api/v1/reports', idToken, {
    method: 'GET',
  });
}

export function fetchPrivateEvidenceForReport(
  idToken: string,
  reportId: string,
): Promise<{ evidence: StoredPrivateEvidenceDocument[] }> {
  return requestJson<{ evidence: StoredPrivateEvidenceDocument[] }>(
    `/api/v1/reports/${encodeURIComponent(reportId)}/private-evidence`,
    idToken,
    { method: 'GET' },
  );
}

export function fetchReportInvestigation(
  idToken: string,
  reportId: string,
): Promise<ReportInvestigationView> {
  return requestJson<ReportInvestigationView>(
    `/api/v1/reports/${encodeURIComponent(reportId)}/investigation`,
    idToken,
    { method: 'GET' },
  );
}

export function submitReportClarification(
  idToken: string,
  reportId: string,
  input: ClarifyReportInput,
): Promise<{
  report: Report;
  clarification: ClarificationThread;
  job: Investigation;
}> {
  return requestJson<{
    report: Report;
    clarification: ClarificationThread;
    job: Investigation;
  }>(`/api/v1/reports/${encodeURIComponent(reportId)}/clarify`, idToken, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function fetchMatches(idToken: string): Promise<{ matches: MatchCandidate[] }> {
  return requestJson<{ matches: MatchCandidate[] }>('/api/v1/matches', idToken, {
    method: 'GET',
  });
}

export function startClaimVerification(
  idToken: string,
  matchId: string,
): Promise<{ claim: VerificationChallenge }> {
  return requestJson<{ claim: VerificationChallenge }>(
    `/api/v1/matches/${encodeURIComponent(matchId)}/claims`,
    idToken,
    { method: 'POST' },
  );
}

export function submitClaimVerification(
  idToken: string,
  claimId: string,
  answers: VerificationAnswerSubmission[],
  mediaIds: string[] = [],
): Promise<{
  claim: VerificationChallenge;
  recovery: HandoverRecord | null;
}> {
  return requestJson<{
    claim: VerificationChallenge;
    recovery: HandoverRecord | null;
  }>(`/api/v1/claims/${encodeURIComponent(claimId)}/submit`, idToken, {
    method: 'POST',
    body: JSON.stringify({ answers, ...(mediaIds.length > 0 ? { mediaIds } : {}) }),
  });
}

export function approveClaimHandover(
  idToken: string,
  claimId: string,
  body: { meetingLocation?: string; scheduledFor?: string; notes?: string } = {},
): Promise<{
  claim: VerificationChallenge | null;
  recovery: HandoverRecord;
}> {
  return requestJson<{
    claim: VerificationChallenge | null;
    recovery: HandoverRecord;
  }>(`/api/v1/claims/${encodeURIComponent(claimId)}/approve`, idToken, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function requestAdditionalClaimEvidence(
  idToken: string,
  claimId: string,
  body: { note?: string; followUpQuestion?: string } = {},
): Promise<{ claim: VerificationChallenge }> {
  return requestJson<{ claim: VerificationChallenge }>(
    `/api/v1/claims/${encodeURIComponent(claimId)}/request-evidence`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}

export function rejectClaimHandover(
  idToken: string,
  claimId: string,
  reason?: string,
): Promise<{ claim: VerificationChallenge }> {
  return requestJson<{ claim: VerificationChallenge }>(
    `/api/v1/claims/${encodeURIComponent(claimId)}/reject`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function escalateClaimReview(
  idToken: string,
  claimId: string,
  reason?: string,
): Promise<{ claim: VerificationChallenge }> {
  return requestJson<{ claim: VerificationChallenge }>(
    `/api/v1/claims/${encodeURIComponent(claimId)}/escalate`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function verifyRecoveryHandoverCode(
  idToken: string,
  recoveryId: string,
  recoveryCode: string,
  notes?: string,
): Promise<{ recovery: HandoverRecord }> {
  return requestJson<{ recovery: HandoverRecord }>(
    `/api/v1/recoveries/${encodeURIComponent(recoveryId)}/verify-code`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify({ recoveryCode, ...(notes ? { notes } : {}) }),
    },
  );
}

export function confirmRecoveryHandover(
  idToken: string,
  recoveryId: string,
  body: { recoveryCode?: string; pickupCode?: string; notes?: string } = {},
): Promise<{ recovery: HandoverRecord }> {
  return requestJson<{ recovery: HandoverRecord }>(
    `/api/v1/recoveries/${encodeURIComponent(recoveryId)}/confirm`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}

export function regenerateRecoveryHandoverCode(
  idToken: string,
  recoveryId: string,
): Promise<{ recovery: HandoverRecord }> {
  return requestJson<{ recovery: HandoverRecord }>(
    `/api/v1/recoveries/${encodeURIComponent(recoveryId)}/regenerate-code`,
    idToken,
    { method: 'POST' },
  );
}

export function revokeRecoveryHandover(
  idToken: string,
  recoveryId: string,
  reason?: string,
): Promise<{ recovery: HandoverRecord }> {
  return requestJson<{ recovery: HandoverRecord }>(
    `/api/v1/recoveries/${encodeURIComponent(recoveryId)}/revoke`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function startReportInvestigation(
  idToken: string,
  reportId: string,
): Promise<{ job: Investigation }> {
  return requestJson<{ job: Investigation }>(
    `/api/v1/reports/${encodeURIComponent(reportId)}/investigation`, idToken,
    { method: 'POST' },
  );
}

export function retryAgentJob(
  idToken: string,
  jobId: string,
): Promise<{ job: Investigation }> {
  return requestJson<{ job: Investigation }>(
    `/api/v1/agent-jobs/${encodeURIComponent(jobId)}/retry`,
    idToken,
    { method: 'POST' },
  );
}

export function fetchClaims(
  idToken: string,
): Promise<{ claims: VerificationChallenge[] }> {
  return requestJson<{ claims: VerificationChallenge[] }>('/api/v1/claims', idToken, {
    method: 'GET',
  });
}

export function fetchNotifications(
  idToken: string,
): Promise<{ notifications: NotificationItem[] }> {
  return requestJson<{ notifications: NotificationItem[] }>(
    '/api/v1/notifications',
    idToken,
    { method: 'GET' },
  );
}

export function markNotificationAsRead(
  idToken: string,
  notificationId: string,
): Promise<{ id: string; read: true }> {
  return requestJson<{ id: string; read: true }>(
    `/api/v1/notifications/${encodeURIComponent(notificationId)}/read`,
    idToken,
    { method: 'PATCH' },
  );
}

export function markAllNotificationsAsRead(
  idToken: string,
): Promise<{ updatedCount: number }> {
  return requestJson<{ updatedCount: number }>(
    '/api/v1/notifications/read-all',
    idToken,
    { method: 'POST' },
  );
}

export function fetchAgentJobs(
  idToken: string,
): Promise<{ agentJobs: Investigation[] }> {
  return requestJson<{ agentJobs: Investigation[] }>('/api/v1/agent-jobs', idToken, {
    method: 'GET',
  });
}

export function fetchAgentEvents(
  idToken: string,
): Promise<{ agentEvents: AgentActivityLog[] }> {
  return requestJson<{ agentEvents: AgentActivityLog[] }>(
    '/api/v1/agent-events',
    idToken,
    { method: 'GET' },
  );
}

export function fetchRecoveries(
  idToken: string,
): Promise<{ recoveries: HandoverRecord[] }> {
  return requestJson<{ recoveries: HandoverRecord[] }>('/api/v1/recoveries', idToken, {
    method: 'GET',
  });
}

export interface AdminOverviewData {
  counts: {
    reports: number;
    matches: number;
    claims: number;
    agentJobs: number;
    recoveries: number;
  };
  recentReports: Report[];
}

export function fetchAdminOverview(idToken: string): Promise<AdminOverviewData> {
  return requestJson<AdminOverviewData>('/api/v1/admin/overview', idToken, {
    method: 'GET',
  });
}

export function grantAdminRole(
  idToken: string,
  targetUid: string,
): Promise<{ targetUid: string; grantedByUid: string }> {
  return requestJson<{ targetUid: string; grantedByUid: string }>(
    '/api/v1/admin/grants',
    idToken,
    {
      method: 'POST',
      body: JSON.stringify({ targetUid }),
    },
  );
}
