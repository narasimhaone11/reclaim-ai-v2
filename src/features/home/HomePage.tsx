import {
  ArrowRight,
  Bell,
  FileSearch,
  LogIn,
  PackageCheck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import type { NotificationItem, Report } from '../../shared/types/domain.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';
import {
  formatFriendlyDate,
  formatReportStatusForUser,
  USER_CATEGORY_LABELS,
} from '../../shared/utils/reportLabels.ts';
import { PrivatePhotoThumb } from '../../components/ui/PrivatePhotoThumb.tsx';

interface HomePageProps {
  onNavigate: (route: AppRouteId) => void;
  reports: Report[];
  notifications: NotificationItem[];
  loadingData: boolean;
  dataError: string | null;
}

export function HomePage({
  onNavigate,
  reports,
  notifications,
  loadingData,
  dataError,
}: HomePageProps) {
  const { user, authReady, signingIn, signInWithGoogle } = useAuth();

  const recentReports = reports.slice(0, 3);
  const relevantNotifications = notifications.slice(0, 3);

  return (
    <div className="space-y-8">
      {/* Primary Hero */}
      <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 sm:p-8">
        <div className="max-w-xl space-y-2">
          <h1 className="text-3xl font-bold tracking-tight text-[#102421] sm:text-4xl">
            Lost something?
          </h1>
          <p className="text-base text-[#4A615D] sm:text-lg">
            Let&apos;s get it back.
          </p>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate('report-lost')}
            className="inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl bg-[#087F73] px-5 py-3.5 text-base font-semibold text-white transition-colors duration-150 hover:bg-[#06665C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
          >
            <FileSearch className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>I lost something</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('report-found')}
            className="inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border border-[#CBD7D3] bg-[#F7F9F8] px-5 py-3.5 text-base font-semibold text-[#102421] transition-colors duration-150 hover:bg-[#EDF2F0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
          >
            <PackageCheck className="h-5 w-5 shrink-0 text-[#087F73]" aria-hidden="true" />
            <span>I found something</span>
          </button>
        </div>
      </section>

      {/* Sign-in Prompt for Guests */}
      {authReady && !user ? (
        <section className="flex flex-col gap-4 rounded-2xl border border-[#DCE4E1] bg-white p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#102421]">
              Sign in to track your reports
            </h2>
            <p className="text-sm text-[#4A615D]">
              Save lost or found reports and receive match updates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            disabled={signingIn}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>{signingIn ? 'Signing in…' : 'Sign in with Google'}</span>
          </button>
        </section>
      ) : null}

      {dataError ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          {dataError}
        </div>
      ) : null}

      {/* Recent Reports & Notifications */}
      {user ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Recent Reports */}
          <section
            aria-labelledby="home-recent-reports-heading"
            className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2
                id="home-recent-reports-heading"
                className="text-base font-semibold text-[#102421]"
              >
                Your recent reports
              </h2>
              {reports.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="inline-flex min-h-[40px] items-center gap-1 text-xs font-medium text-[#087F73] hover:underline underline-offset-4 whitespace-nowrap"
                >
                  <span>View all</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {loadingData ? (
              <p className="py-4 text-sm text-[#4A615D]">Loading your reports…</p>
            ) : recentReports.length === 0 ? (
              <div className="py-4 space-y-1">
                <p className="text-sm font-medium text-[#102421]">No reports yet</p>
                <p className="text-xs text-[#4A615D]">
                  Tap &ldquo;I lost something&rdquo; or &ldquo;I found something&rdquo; above to get started.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[#EDF2F0]">
                {recentReports.map((report) => (
                  <li key={report.id} className="py-3 first:pt-0 last:pb-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('reports')}
                      className="flex w-full items-center gap-3.5 rounded-xl p-1.5 text-left transition-colors hover:bg-[#F7F9F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                    >
                      <PrivatePhotoThumb
                        mediaId={report.privateMediaIds[0]}
                        category={report.categoryHint}
                        alt={report.title}
                        className="h-12 w-12"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="truncate text-sm font-semibold text-[#102421]">
                          {report.title}
                        </p>
                        <p className="truncate text-xs text-[#4A615D]">
                          {report.type === 'lost' ? 'Lost' : 'Found'} ·{' '}
                          {report.location.campusZone ?? report.location.venueLabel} ·{' '}
                          {USER_CATEGORY_LABELS[report.categoryHint]}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-medium text-[#087F73]">
                        {formatReportStatusForUser(report.status)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Relevant Match Notifications */}
          <section
            aria-labelledby="home-notifications-heading"
            className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2
                id="home-notifications-heading"
                className="text-base font-semibold text-[#102421]"
              >
                Updates
              </h2>
              {notifications.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onNavigate('notifications')}
                  className="inline-flex min-h-[40px] items-center gap-1 text-xs font-medium text-[#087F73] hover:underline underline-offset-4 whitespace-nowrap"
                >
                  <span>All alerts</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {loadingData ? (
              <p className="py-4 text-sm text-[#4A615D]">Checking updates…</p>
            ) : relevantNotifications.length === 0 ? (
              <div className="flex items-start gap-3 py-4">
                <Bell className="mt-0.5 h-4 w-4 shrink-0 text-[#4A615D]" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#102421]">No updates yet</p>
                  <p className="text-xs text-[#4A615D]">
                    We&apos;ll notify you here when a possible match or verification step appears.
                  </p>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-[#EDF2F0]">
                {relevantNotifications.map((item) => (
                  <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('notifications')}
                      className="block w-full rounded-xl p-1.5 text-left transition-colors hover:bg-[#F7F9F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium text-[#102421]">
                          {item.title}
                        </p>
                        <span className="shrink-0 text-xs text-[#4A615D]">
                          {formatFriendlyDate(item.createdAt)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-[#4A615D]">
                        {item.message}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
