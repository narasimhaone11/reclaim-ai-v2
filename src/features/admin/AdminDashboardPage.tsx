import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Lock, LogIn, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import {
  fetchAdminOverview,
  grantAdminRole,
  type AdminOverviewData,
} from '../../services/apiClient.ts';
import { APP_SUPPORT } from '../../shared/constants/support.ts';
import type { SystemHealthData } from '../../shared/types/api.ts';
import { PageHeader } from '../../components/ui/PageHeader.tsx';
import { SectionCard } from '../../components/ui/SectionCard.tsx';

interface AdminDashboardPageProps {
  health: SystemHealthData | null;
  healthLoading: boolean;
  healthError: string | null;
}

export function AdminDashboardPage({
  health,
  healthLoading,
  healthError,
}: AdminDashboardPageProps) {
  const { user, isAdmin, authReady, signingIn, signInWithGoogle, getIdToken } = useAuth();
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [targetUid, setTargetUid] = useState('');
  const [grantFeedback, setGrantFeedback] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (!user || !isAdmin) return;
    setAdminError(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const data = await fetchAdminOverview(token);
      setOverview(data);
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to load admin overview.',
      );
    }
  }, [user, isAdmin, getIdToken]);

  useEffect(() => {
    if (!authReady || !user || !isAdmin) {
      setOverview(null);
      return;
    }
    void loadOverview();
  }, [authReady, user, isAdmin, loadOverview]);

  const handleGrantAdmin = async (event: FormEvent) => {
    event.preventDefault();
    setGrantFeedback(null);
    setAdminError(null);

    const token = await getIdToken();
    if (!token) return;

    try {
      const res = await grantAdminRole(token, targetUid.trim());
      setGrantFeedback(`Admin grant recorded for UID ${res.targetUid}.`);
      setTargetUid('');
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Failed to grant administrator role.',
      );
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Administrator Oversight · Server-Enforced RBAC"
        title="Admin Dashboard"
        description="Inspect cross-system investigations, manage trusted administrator grants, and audit system readiness."
      />

      {!authReady ? (
        <SectionCard>
          <p className="text-sm text-[#4A615D]">Checking authorization status…</p>
        </SectionCard>
      ) : !user ? (
        <SectionCard className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#102421]">
              Administrator Sign-In Required
            </h2>
            <p className="text-sm text-[#4A615D]">
              Sign in with an authorized administrator Google account. Ordinary accounts cannot
              self-assign admin privileges.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            disabled={signingIn}
            className="inline-flex items-center gap-2 rounded-lg bg-[#087F73] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>{signingIn ? 'Signing In…' : 'Sign In with Google'}</span>
          </button>
        </SectionCard>
      ) : !isAdmin ? (
        <section
          role="alert"
          className="rounded-xl border border-[#F2D3A0] bg-[#FEF9EE] p-5 text-[#102421]"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold">
                Administrator Access Restricted (403)
              </h2>
              <p className="text-sm text-[#4A615D]">
                Your account (<span className="font-mono">{user.email}</span>) holds the standard{' '}
                <span className="font-mono">member</span> role. Administrator privileges are
                enforced server-side and in Firestore security rules, and cannot be self-selected.
              </p>
            </div>
          </div>
        </section>
      ) : (
        <>
          {adminError ? (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              {adminError}
            </div>
          ) : null}

          <section aria-label="System Collection Counts" className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <SectionCard className="p-4">
              <p className="text-xs text-[#4A615D]">Reports</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                {overview ? overview.counts.reports : '…'}
              </p>
            </SectionCard>
            <SectionCard className="p-4">
              <p className="text-xs text-[#4A615D]">Matches</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                {overview ? overview.counts.matches : '…'}
              </p>
            </SectionCard>
            <SectionCard className="p-4">
              <p className="text-xs text-[#4A615D]">Claims</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                {overview ? overview.counts.claims : '…'}
              </p>
            </SectionCard>
            <SectionCard className="p-4">
              <p className="text-xs text-[#4A615D]">Agent Jobs</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                {overview ? overview.counts.agentJobs : '…'}
              </p>
            </SectionCard>
            <SectionCard className="p-4">
              <p className="text-xs text-[#4A615D]">Recoveries</p>
              <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                {overview ? overview.counts.recoveries : '…'}
              </p>
            </SectionCard>
          </section>

          <SectionCard>
            <form onSubmit={(e) => void handleGrantAdmin(e)} className="space-y-4">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[#087F73]" aria-hidden="true" />
                <h2 className="text-base font-semibold text-[#102421]">
                  Grant Trusted Administrator Privilege
                </h2>
              </div>
              <p className="text-xs text-[#4A615D]">
                Writes an explicit grant record into the protected{' '}
                <span className="font-mono">/admins/&#123;uid&#125;</span> collection.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="admin-target-uid" className="sr-only">
                  Target User UID
                </label>
                <input
                  id="admin-target-uid"
                  type="text"
                  required
                  value={targetUid}
                  onChange={(e) => setTargetUid(e.target.value)}
                  placeholder="Target Firebase User UID"
                  className="flex-1 min-w-[220px] rounded-lg border border-[#CBD7D3] bg-white px-3.5 py-2 font-mono text-xs text-[#102421] focus:border-[#087F73] focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#087F73] px-4 py-2 text-xs font-semibold text-white hover:bg-[#06665C] whitespace-nowrap"
                >
                  Grant Admin Access
                </button>
              </div>
              {grantFeedback ? (
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#087F73]">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{grantFeedback}</span>
                </p>
              ) : null}
            </form>
          </SectionCard>
          <SectionCard className="p-0 overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#DCE4E1] px-6 py-4">
              <h2 className="text-sm font-semibold text-[#102421]">
                Live Server &amp; Environment Diagnostics
              </h2>
              <span className="font-mono text-xs text-[#4A615D]">
                GET /api/v1/health
              </span>
            </div>

            {healthError ? (
              <div role="alert" className="p-6 text-sm text-red-700">
                Unable to read backend diagnostics: {healthError}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#DCE4E1] bg-[#F7F9F8] text-xs font-medium text-[#4A615D]">
                    <tr>
                      <th scope="col" className="px-6 py-3">Subsystem</th>
                      <th scope="col" className="px-6 py-3">Live State</th>
                      <th scope="col" className="px-6 py-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF2F0]">
                    <tr>
                      <td className="px-6 py-3.5 font-medium text-[#102421]">Express API</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-[#087F73]">
                        {healthLoading ? 'checking' : health?.status ?? 'unavailable'}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-[#4A615D]">
                        Uptime{' '}
                        <span className="font-mono tabular-nums">
                          {health ? `${health.uptimeSeconds}s` : '—'}
                        </span>{' '}
                        · Node {health?.capabilities.nodeVersion ?? '—'}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-6 py-3.5 font-medium text-[#102421]">Gemini API Key</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-[#102421]">
                        {health?.capabilities.geminiApiConfigured ? 'configured' : 'missing'}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-[#4A615D]">
                        Server-side only via process.env.GEMINI_API_KEY
                      </td>
                    </tr>
                    <tr>
                      <td className="px-6 py-3.5 font-medium text-[#102421]">Firebase Auth &amp; DB</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-[#087F73]">
                        {health?.capabilities.firebaseConfigPresent ? 'configured' : 'missing'}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-[#4A615D]">
                        Google Sign-In &amp; Cloud Firestore with hardened rules deployed
                      </td>
                    </tr>
                    <tr>
                      <td className="px-6 py-3.5 font-medium text-[#102421]">Private Image Storage</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-[#087F73]">
                        {health?.capabilities.privateStorageMode ?? 'firestore_private'}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-[#4A615D]">
                        Validated magic-byte upload &amp; owner/admin authenticated retrieval
                      </td>
                    </tr>
                    <tr>
                      <td className="px-6 py-3.5 font-medium text-[#102421]">Background Investigations</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-[#087F73]">
                        in_process_async_with_retry
                      </td>
                      <td className="px-6 py-3.5 text-xs text-[#4A615D]">
                        Runs detached via Node async queue on report create/update; persisted job states support manual retry on Cloud Run restarts.
                      </td>
                    </tr>
                    <tr>
                      <td className="px-6 py-3.5 font-medium text-[#102421]">Support &amp; Contact Email</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-[#087F73]">
                        {APP_SUPPORT.email}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-[#4A615D]">
                        {APP_SUPPORT.supportHours}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
