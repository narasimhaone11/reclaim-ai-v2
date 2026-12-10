import { isInvestigationStale } from '../../shared/utils/investigationStatus.ts';
import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Eye,
  Lock,
  LogIn,
  Pencil,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import {
  closeReport,
  fetchAgentJobs,
  fetchPrivateEvidenceForReport,
  retryAgentJob,
  startReportInvestigation,
  updateReport,
} from '../../services/apiClient.ts';
import {
  CAMPUS_ZONES,
  ITEM_CATEGORIES,
  VALIDATION_LIMITS,
  type CampusZone,
  type ItemCategory,
} from '../../shared/constants/domain.ts';
import type { Investigation, Report } from '../../shared/types/domain.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';
import {
  formatFriendlyDate,
  formatInvestigationStatusForUser,
  formatReportStatusForUser,
  USER_CATEGORY_LABELS,
} from '../../shared/utils/reportLabels.ts';
import { updateReportSchema } from '../../validation/report.schema.ts';
import {
  buildVenueLabel,
  CampusLocationInput,
} from '../../components/forms/CampusLocationInput.tsx';
import { InvestigationProgress } from '../../components/reports/InvestigationProgress.tsx';
import { PrivatePhotoThumb } from '../../components/ui/PrivatePhotoThumb.tsx';

interface MyReportsPageProps {
  reports: Report[];
  loading: boolean;
  error: string | null;
  onNavigate: (route: AppRouteId) => void;
  onReportsChanged: () => void;
}

type ReportFilter = 'all' | 'lost' | 'found' | 'closed';

interface PrivateClueView {
  prompts: string[];
  secrets: string[];
}

function toLocalInputValue(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  }
  const shifted = new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

function extractCustomSpot(zone: CampusZone, venueLabel: string): string {
  if (zone === 'Other') {
    return venueLabel === 'Other campus area' ? '' : venueLabel;
  }
  const prefix = `${zone} — `;
  if (venueLabel.startsWith(prefix)) {
    return venueLabel.slice(prefix.length);
  }
  return venueLabel === zone ? '' : venueLabel;
}

export function MyReportsPage({
  reports,
  loading,
  error,
  onNavigate,
  onReportsChanged,
}: MyReportsPageProps) {
  const { user, authReady, signingIn, signInWithGoogle, getIdToken } = useAuth();
  const [filter, setFilter] = useState<ReportFilter>('all');
  const [jobsByReportId, setJobsByReportId] = useState<Record<string, Investigation>>({});
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  // Expanded detail view
  const [viewedReportId, setViewedReportId] = useState<string | null>(null);
  const [cluesByReportId, setCluesByReportId] = useState<Record<string, PrivateClueView>>({});
  const [loadingClueId, setLoadingClueId] = useState<string | null>(null);

  // Inline edit state
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<ItemCategory>('other');
  const [editDescription, setEditDescription] = useState('');
  const [editCampusZone, setEditCampusZone] = useState<CampusZone>('Library');
  const [editCustomSpot, setEditCustomSpot] = useState('');
  const [editOccurredAt, setEditOccurredAt] = useState('');
  const [editStorageLocation, setEditStorageLocation] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Inline close confirmation state
  const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null);
  const [closingId, setClosingId] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!authReady || !user) {
      setJobsByReportId({});
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const token = await getIdToken();
        if (!token || cancelled) return;
        const res = await fetchAgentJobs(token);
        if (cancelled) return;
        const map: Record<string, Investigation> = {};
        for (const job of res.agentJobs) {
          if (!map[job.triggerReportId]) {
            map[job.triggerReportId] = job;
          }
        }
        setJobsByReportId(map);
      } catch {
        // Non-blocking UI enhancement
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, reports.length, getIdToken]);

  const handleRetryJob = async (reportId: string, jobId?: string) => {
    setActionError(null);
    setActionSuccess(null);
    setRetryingJobId(reportId);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Please sign in again.');
      const res = jobId
        ? await retryAgentJob(token, jobId)
        : await startReportInvestigation(token, reportId);
      setJobsByReportId((prev) => ({
        ...prev,
        [res.job.triggerReportId]: res.job,
      }));
      setActionSuccess(jobId ? 'Search retry submitted.' : 'Search started.');
      onReportsChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to retry matching right now.',
      );
    } finally {
      setRetryingJobId(null);
    }
  };

  const filteredReports = reports.filter((report) => {
    if (filter === 'all') return true;
    if (filter === 'closed') return report.status === 'closed' || report.status === 'reunited';
    return report.type === filter;
  });

  const handleToggleView = async (report: Report) => {
    setActionError(null);
    if (viewedReportId === report.id) {
      setViewedReportId(null);
      return;
    }

    setEditingReportId(null);
    setConfirmCloseId(null);
    setViewedReportId(report.id);

    if (report.hasConfidentialEvidence && !cluesByReportId[report.id]) {
      setLoadingClueId(report.id);
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetchPrivateEvidenceForReport(token, report.id);
        const prompts = res.evidence.flatMap((ev) => ev.cluePrompts ?? []);
        const secrets = res.evidence.flatMap((ev) => ev.clueSecrets ?? []);
        setCluesByReportId((prev) => ({
          ...prev,
          [report.id]: { prompts, secrets },
        }));
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Unable to load private details.',
        );
      } finally {
        setLoadingClueId(null);
      }
    }
  };

  const handleStartEdit = (report: Report) => {
    setActionError(null);
    setActionSuccess(null);
    setViewedReportId(null);
    setConfirmCloseId(null);

    const detectedZone: CampusZone =
      report.location.campusZone && CAMPUS_ZONES.includes(report.location.campusZone)
        ? report.location.campusZone
        : 'Other';

    setEditingReportId(report.id);
    setEditTitle(report.title);
    setEditCategory(report.categoryHint);
    setEditDescription(report.description);
    setEditCampusZone(detectedZone);
    setEditCustomSpot(extractCustomSpot(detectedZone, report.location.venueLabel));
    setEditOccurredAt(toLocalInputValue(report.occurredAt));
    setEditStorageLocation(report.storageLocation ?? '');
  };

  const handleSaveEdit = async (event: FormEvent, report: Report) => {
    event.preventDefault();
    setActionError(null);
    setActionSuccess(null);

    if (editCampusZone === 'Other' && editCustomSpot.trim().length < 2) {
      setActionError('Please enter where on campus this happened.');
      return;
    }

    setSavingEdit(true);
    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Please sign in again to save changes.');
      }

      const payload = updateReportSchema.parse({
        title: editTitle.trim(),
        description: editDescription.trim(),
        categoryHint: editCategory,
        occurredAt: new Date(editOccurredAt).toISOString(),
        location: {
          campusZone: editCampusZone,
          venueLabel: buildVenueLabel(editCampusZone, editCustomSpot),
          cityOrArea: report.location.cityOrArea || 'Campus',
        },
        ...(report.type === 'found' && editStorageLocation.trim().length >= 2
          ? { storageLocation: editStorageLocation.trim() }
          : {}),
      });

      await updateReport(token, report.id, payload);
      setEditingReportId(null);
      setActionSuccess('Report updated.');
      onReportsChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to update this report.',
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmClose = async (reportId: string) => {
    setActionError(null);
    setActionSuccess(null);
    setClosingId(reportId);
    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Please sign in again to close this report.');
      }
      await closeReport(token, reportId);
      setConfirmCloseId(null);
      if (viewedReportId === reportId) {
        setViewedReportId(null);
      }
      setActionSuccess('Report closed.');
      onReportsChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to close this report.',
      );
    } finally {
      setClosingId(null);
    }
  };

  if (authReady && !user) {
    return (
      <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 sm:p-8 space-y-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#102421]">My Reports</h1>
          <p className="text-sm text-[#4A615D]">
            Sign in with Google to view, edit, or close your lost and found reports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          disabled={signingIn}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>{signingIn ? 'Signing in…' : 'Sign in with Google'}</span>
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#102421]">
            My Reports
          </h1>
          <p className="text-sm text-[#4A615D]">
            Track status updates or edit details anytime.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter reports"
          className="inline-flex items-center gap-1 rounded-xl border border-[#DCE4E1] bg-white p-1"
        >
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'lost', label: 'Lost' },
              { id: 'found', label: 'Found' },
              { id: 'closed', label: 'Closed' },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                aria-pressed={active}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73] ${
                  active
                    ? 'bg-[#087F73] text-white'
                    : 'text-[#4A615D] hover:bg-[#F7F9F8] hover:text-[#102421]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {error || actionError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <span>{actionError ?? error}</span>
        </div>
      ) : null}

      {actionSuccess ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-[#CBE6E1] bg-[#E9F5F3] p-4 text-sm font-medium text-[#087F73]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionSuccess}</span>
        </div>
      ) : null}

      {loading ? (
        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 text-sm text-[#4A615D]">
          Loading your reports…
        </section>
      ) : filteredReports.length === 0 ? (
        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E9F5F3] text-[#087F73]">
            <ClipboardList className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#102421]">
              {reports.length === 0 ? 'No reports yet' : 'No matching reports'}
            </h2>
            <p className="mx-auto max-w-sm text-sm text-[#4A615D]">
              {reports.length === 0
                ? 'When you report a lost or found item, it will appear here.'
                : 'Try switching the filter above to see your other reports.'}
            </p>
          </div>
          {reports.length === 0 ? (
            <div className="flex flex-wrap justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('report-lost')}
                className="min-h-[44px] rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C]"
              >
                I lost something
              </button>
              <button
                type="button"
                onClick={() => onNavigate('report-found')}
                className="min-h-[44px] rounded-xl border border-[#CBD7D3] bg-white px-5 py-2.5 text-sm font-semibold text-[#102421] hover:bg-[#F7F9F8]"
              >
                I found something
              </button>
            </div>
          ) : null}
        </section>
      ) : (
        <ul className="space-y-4">
          {filteredReports.map((report) => {
            const isEditable =
              report.status !== 'closed' && report.status !== 'reunited';
            const isViewing = viewedReportId === report.id;
            const isEditing = editingReportId === report.id;
            const isConfirmingClose = confirmCloseId === report.id;
            const userStatus = formatReportStatusForUser(report.status);
            const clues = cluesByReportId[report.id];
            const relatedJob = jobsByReportId[report.id];
            const canStartSearch = isEditable && report.reporterUid === user?.uid;
            const needsRetry = canStartSearch &&
              (!relatedJob || relatedJob.status === 'retry_required' || relatedJob.status === 'failed' || isInvestigationStale(relatedJob));
            const retrying = retryingJobId === report.id;

            return (
              <li
                key={report.id}
                className="rounded-2xl border border-[#DCE4E1] bg-white p-5 space-y-4"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <PrivatePhotoThumb
                      mediaId={report.privateMediaIds[0]}
                      category={report.categoryHint}
                      alt={report.title}
                      className="h-14 w-14"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-[#102421] truncate">
                          {report.title}
                        </h2>
                        <span className="text-xs font-medium text-[#4A615D]">
                          · {report.type === 'lost' ? 'Lost' : 'Found'}
                        </span>
                      </div>
                      <p className="text-xs text-[#4A615D]">
                        {report.location.venueLabel} · {formatFriendlyDate(report.occurredAt)}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-[#087F73]">
                          Status: {userStatus}
                        </span>
                        {relatedJob && isEditable ? (
                          <span className="text-[#4A615D]">
                            · Search: {formatInvestigationStatusForUser(relatedJob.status)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {needsRetry ? (
                      <button
                        type="button"
                        disabled={retrying}
                        onClick={() => void handleRetryJob(report.id, relatedJob?.id)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] px-3.5 py-2 text-xs font-semibold text-[#D97706] hover:bg-[#FDEFC7] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>
                          {retrying ? 'Starting…' : relatedJob ? 'Retry search' : 'Start search'}
                        </span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void handleToggleView(report)}
                      aria-expanded={isViewing}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-xs font-medium text-[#102421] hover:bg-[#F7F9F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#4A615D]" aria-hidden="true" />
                      <span>{isViewing ? 'Hide' : 'View'}</span>
                    </button>

                    {isEditable ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            isEditing
                              ? setEditingReportId(null)
                              : handleStartEdit(report)
                          }
                          aria-expanded={isEditing}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-xs font-medium text-[#102421] hover:bg-[#F7F9F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                        >
                          <Pencil className="h-3.5 w-3.5 text-[#4A615D]" aria-hidden="true" />
                          <span>{isEditing ? 'Cancel edit' : 'Edit'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingReportId(null);
                            setConfirmCloseId(isConfirmingClose ? null : report.id);
                          }}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE4E1] bg-white px-3.5 py-2 text-xs font-medium text-[#4A615D] hover:border-red-200 hover:bg-red-50 hover:text-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Close</span>
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Inline Close Confirmation */}
                {isConfirmingClose ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-4">
                    <p className="text-sm text-[#102421]">
                      Close this report? You can still view it later, and we will stop looking for matches.
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmCloseId(null)}
                        className="min-h-[40px] rounded-xl border border-[#CBD7D3] bg-white px-4 py-2 text-xs font-medium text-[#102421] hover:bg-[#F7F9F8]"
                      >
                        Keep open
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmClose(report.id)}
                        disabled={closingId === report.id}
                        className="min-h-[40px] rounded-xl bg-[#102421] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E3B36] disabled:opacity-60"
                      >
                        {closingId === report.id ? 'Closing…' : 'Yes, close report'}
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Expanded View */}
                {isViewing ? (
                  <div className="border-t border-[#EDF2F0] pt-4 space-y-3 text-sm">
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-[#4A615D]">Description</p>
                      <p className="whitespace-pre-line text-[#102421]">
                        {report.description}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                      <div>
                        <p className="font-medium text-[#4A615D]">Category</p>
                        <p className="mt-0.5 text-[#102421]">
                          {USER_CATEGORY_LABELS[report.categoryHint]}
                        </p>
                      </div>
                      <div>
                        <p className="font-medium text-[#4A615D]">Location</p>
                        <p className="mt-0.5 text-[#102421]">
                          {report.location.venueLabel}
                        </p>
                      </div>
                      {report.storageLocation ? (
                        <div className="sm:col-span-2">
                          <p className="font-medium text-[#4A615D]">Kept at</p>
                          <p className="mt-0.5 text-[#102421]">
                            {report.storageLocation}
                          </p>
                        </div>
                      ) : null}
                    </div>

                    <InvestigationProgress
                      report={report}
                      onNavigate={onNavigate}
                      onClarificationSubmitted={onReportsChanged}
                    />

                    {report.hasConfidentialEvidence ? (
                      <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-3.5 space-y-1.5">
                        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#102421]">
                          <Lock className="h-3.5 w-3.5 text-[#087F73]" aria-hidden="true" />
                          <span>Your private verification detail</span>
                        </p>
                        {loadingClueId === report.id ? (
                          <p className="text-xs text-[#4A615D]">Loading…</p>
                        ) : clues && clues.secrets.length > 0 ? (
                          <ul className="space-y-1 text-xs text-[#102421]">
                            {clues.secrets.map((secret, idx) => (
                              <li key={idx}>
                                <span className="text-[#4A615D]">
                                  {clues.prompts[idx] ?? 'Detail'}:{' '}
                                </span>
                                {secret}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-xs text-[#4A615D]">
                            Private photo attached.
                          </p>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Inline Edit Form */}
                {isEditing ? (
                  <form
                    onSubmit={(e) => void handleSaveEdit(e, report)}
                    className="border-t border-[#EDF2F0] pt-4 space-y-4"
                  >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`edit-title-${report.id}`}
                          className="block text-xs font-medium text-[#102421]"
                        >
                          Item name
                        </label>
                        <input
                          id={`edit-title-${report.id}`}
                          type="text"
                          required
                          minLength={VALIDATION_LIMITS.TITLE_MIN}
                          maxLength={VALIDATION_LIMITS.TITLE_MAX}
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] focus:border-[#087F73] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`edit-cat-${report.id}`}
                          className="block text-xs font-medium text-[#102421]"
                        >
                          Category
                        </label>
                        <select
                          id={`edit-cat-${report.id}`}
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as ItemCategory)}
                          className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] focus:border-[#087F73] focus:outline-none"
                        >
                          {(Object.values(ITEM_CATEGORIES) as ItemCategory[]).map((cat) => (
                            <option key={cat} value={cat}>
                              {USER_CATEGORY_LABELS[cat]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={`edit-desc-${report.id}`}
                        className="block text-xs font-medium text-[#102421]"
                      >
                        Description
                      </label>
                      <textarea
                        id={`edit-desc-${report.id}`}
                        rows={3}
                        required
                        minLength={VALIDATION_LIMITS.DESCRIPTION_MIN}
                        maxLength={VALIDATION_LIMITS.DESCRIPTION_MAX}
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                        className="w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] focus:border-[#087F73] focus:outline-none"
                      />
                    </div>

                    <CampusLocationInput
                      idPrefix={`edit-loc-${report.id}`}
                      campusZone={editCampusZone}
                      customSpot={editCustomSpot}
                      onZoneChange={setEditCampusZone}
                      onCustomSpotChange={setEditCustomSpot}
                    />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`edit-time-${report.id}`}
                          className="block text-xs font-medium text-[#102421]"
                        >
                          Approximate date and time
                        </label>
                        <input
                          id={`edit-time-${report.id}`}
                          type="datetime-local"
                          required
                          value={editOccurredAt}
                          onChange={(e) => setEditOccurredAt(e.target.value)}
                          className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 font-mono text-sm text-[#102421] focus:border-[#087F73] focus:outline-none"
                        />
                      </div>

                      {report.type === 'found' ? (
                        <div className="space-y-1.5">
                          <label
                            htmlFor={`edit-storage-${report.id}`}
                            className="block text-xs font-medium text-[#102421]"
                          >
                            Where is the item being kept?
                          </label>
                          <input
                            id={`edit-storage-${report.id}`}
                            type="text"
                            maxLength={VALIDATION_LIMITS.STORAGE_LOCATION_MAX}
                            value={editStorageLocation}
                            onChange={(e) => setEditStorageLocation(e.target.value)}
                            className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-sm text-[#102421] focus:border-[#087F73] focus:outline-none"
                          />
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingReportId(null)}
                        className="min-h-[42px] rounded-xl border border-[#CBD7D3] bg-white px-4 py-2 text-xs font-medium text-[#102421] hover:bg-[#F7F9F8]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingEdit}
                        className="min-h-[42px] rounded-xl bg-[#087F73] px-5 py-2 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-60"
                      >
                        {savingEdit ? 'Saving…' : 'Save changes'}
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
