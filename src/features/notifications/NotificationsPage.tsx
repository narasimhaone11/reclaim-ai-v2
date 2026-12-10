import { useState } from 'react';
import { Bell, CheckCheck, ChevronRight, LogIn } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import {
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../../services/apiClient.ts';
import type { NotificationItem } from '../../shared/types/domain.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';
import { formatFriendlyDate } from '../../shared/utils/reportLabels.ts';

type NotificationFilter = 'all' | 'matches' | 'updates';

interface NotificationsPageProps {
  notifications: NotificationItem[];
  loading: boolean;
  error: string | null;
  onNavigate: (route: AppRouteId) => void;
  onNotificationsChanged: () => void;
}

function resolveNotificationTarget(item: NotificationItem): AppRouteId {
  if (item.navigationTarget) {
    return item.navigationTarget;
  }
  if (item.kind === 'additional_evidence_required') {
    return 'reports';
  }
  return 'matches';
}

export function NotificationsPage({
  notifications,
  loading,
  error,
  onNavigate,
  onNotificationsChanged,
}: NotificationsPageProps) {
  const { user, authReady, signingIn, signInWithGoogle, getIdToken } = useAuth();
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [actionError, setActionError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleMarkRead = async (notificationId: string) => {
    setActionError(null);
    const token = await getIdToken();
    if (!token) return;
    try {
      await markNotificationAsRead(token, notificationId);
      onNotificationsChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to mark notification as read.',
      );
    }
  };

  const handleMarkAllRead = async () => {
    setActionError(null);
    setMarkingAll(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      await markAllNotificationsAsRead(token);
      onNotificationsChanged();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Unable to mark notifications as read.',
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenNotification = async (item: NotificationItem) => {
    if (!item.read) {
      const token = await getIdToken().catch(() => null);
      if (token) {
        await markNotificationAsRead(token, item.id).catch(() => undefined);
        onNotificationsChanged();
      }
    }
    onNavigate(resolveNotificationTarget(item));
  };

  const filtered = notifications.filter((item) => {
    if (filter === 'all') return true;
    if (filter === 'matches') {
      return (
        item.kind === 'match_found' ||
        item.kind === 'additional_evidence_required' ||
        item.kind === 'investigation_completed' ||
        item.kind === 'verification_required' ||
        item.kind === 'verification_submitted' ||
        item.kind === 'verification_result'
      );
    }
    return (
      item.kind === 'handover_authorized' ||
      item.kind === 'handover_completed' ||
      item.kind === 'admin_notice'
    );
  });

  if (authReady && !user) {
    return (
      <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 sm:p-8 space-y-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-[#102421]">
            Notifications
          </h1>
          <p className="text-sm text-[#4A615D]">
            Sign in with Google to view updates on your reports and matches.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          disabled={signingIn}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60"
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
            Notifications
          </h1>
          <p className="text-sm text-[#4A615D]">
            Alerts about possible matches, verification, and item collection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 ? (
            <button
              type="button"
              disabled={markingAll}
              onClick={() => void handleMarkAllRead()}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2 text-xs font-medium text-[#087F73] hover:bg-[#E9F5F3] disabled:opacity-60"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{markingAll ? 'Updating…' : 'Mark all read'}</span>
            </button>
          ) : null}

          <div
            role="group"
            aria-label="Filter notifications"
            className="inline-flex items-center gap-1 rounded-xl border border-[#DCE4E1] bg-white p-1"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'matches', label: 'Matches' },
                { id: 'updates', label: 'Collection' },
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
      </div>

      {error || actionError ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          {actionError ?? error}
        </div>
      ) : null}

      {loading ? (
        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 text-sm text-[#4A615D]">
          Loading notifications…
        </section>
      ) : filtered.length === 0 ? (
        <section className="rounded-2xl border border-[#DCE4E1] bg-white p-8 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E9F5F3] text-[#087F73]">
            <Bell className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#102421]">
              No notifications yet
            </h2>
            <p className="mx-auto max-w-sm text-sm text-[#4A615D]">
              We&apos;ll notify you here whenever there is a possible match or collection update.
            </p>
          </div>
        </section>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-[#DCE4E1] bg-white">
          <ul className="divide-y divide-[#EDF2F0]">
            {filtered.map((item) => {
              const targetRoute = resolveNotificationTarget(item);
              const openLabel =
                targetRoute === 'reports' ? 'Open My Reports' : 'Open Matches';

              return (
                <li
                  key={item.id}
                  className={`flex flex-wrap items-start justify-between gap-4 p-5 ${
                    item.read ? 'bg-white' : 'bg-[#F7F9F8]'
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[#102421]">
                        {item.title}
                      </p>
                      <span className="text-xs text-[#4A615D]">
                        · {formatFriendlyDate(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-sm text-[#4A615D]">{item.message}</p>
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenNotification(item)}
                        className="inline-flex min-h-[34px] items-center gap-1 text-xs font-semibold text-[#087F73] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                      >
                        <span>{openLabel}</span>
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {!item.read ? (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(item.id)}
                      className="min-h-[38px] shrink-0 rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#087F73] hover:bg-[#E9F5F3]"
                    >
                      Mark read
                    </button>
                  ) : (
                    <span className="text-xs text-[#4A615D]">Read</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
