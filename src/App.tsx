import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext.tsx';
import { db } from './lib/firebase.ts';
import {
  handleFirestoreError,
  OperationType,
} from './lib/firestoreErrors.ts';
import { fetchNotifications, fetchUserReports } from './services/apiClient.ts';
import { fetchSystemHealth } from './services/systemApi.ts';
import type { SystemHealthData } from './shared/types/api.ts';
import type {
  NotificationItem,
  NotificationKind,
  NotificationNavigationTarget,
  Report,
} from './shared/types/domain.ts';
import {
  normalizeHashRoute,
  type AppRouteId,
} from './shared/types/navigation.ts';
import { ErrorBoundary } from './components/ui/ErrorBoundary.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { HomePage } from './features/home/HomePage.tsx';

const MyReportsPage = lazy(() =>
  import('./features/reports/MyReportsPage.tsx').then((m) => ({
    default: m.MyReportsPage,
  })),
);
const ReportLostPage = lazy(() =>
  import('./features/reports/ReportLostPage.tsx').then((m) => ({
    default: m.ReportLostPage,
  })),
);
const ReportFoundPage = lazy(() =>
  import('./features/reports/ReportFoundPage.tsx').then((m) => ({
    default: m.ReportFoundPage,
  })),
);
const MatchesPage = lazy(() =>
  import('./features/matches/MatchesPage.tsx').then((m) => ({
    default: m.MatchesPage,
  })),
);
const NotificationsPage = lazy(() =>
  import('./features/notifications/NotificationsPage.tsx').then((m) => ({
    default: m.NotificationsPage,
  })),
);
const ProfilePage = lazy(() =>
  import('./features/profile/ProfilePage.tsx').then((m) => ({
    default: m.ProfilePage,
  })),
);
const AdminDashboardPage = lazy(() =>
  import('./features/admin/AdminDashboardPage.tsx').then((m) => ({
    default: m.AdminDashboardPage,
  })),
);

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[220px] items-center justify-center rounded-2xl border border-[#DCE4E1] bg-white p-6 text-sm font-medium text-[#4A615D]"
    >
      <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#087F73]" aria-hidden="true" />
      <span>Loading view…</span>
    </div>
  );
}

function ReclaimRouter() {
  const { user, isAdmin, authReady, getIdToken } = useAuth();
  const [activeRoute, setActiveRoute] = useState<AppRouteId>(() =>
    normalizeHashRoute(window.location.hash),
  );

  // User data synchronized from Firestore via authenticated backend endpoints
  const [reports, setReports] = useState<Report[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loadingUserData, setLoadingUserData] = useState(false);
  const [userDataError, setUserDataError] = useState<string | null>(null);

  // Admin diagnostics state (fetched only for verified admins)
  const [health, setHealth] = useState<SystemHealthData | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  const loadUserData = useCallback(async () => {
    if (!user) {
      setReports([]);
      setNotifications([]);
      setUserDataError(null);
      return;
    }

    setLoadingUserData(true);
    setUserDataError(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const [reportsRes, notifRes] = await Promise.all([
        fetchUserReports(token),
        fetchNotifications(token),
      ]);
      setReports(reportsRes.reports);
      setNotifications(notifRes.notifications);
    } catch (err) {
      setUserDataError(
        err instanceof Error ? err.message : 'Unable to load your saved records.',
      );
    } finally {
      setLoadingUserData(false);
    }
  }, [user, getIdToken]);

  useEffect(() => {
    if (!authReady) return;
    void loadUserData();
  }, [authReady, loadUserData]);

  useEffect(() => {
    if (!authReady || !user?.uid) return;

    const notificationsQuery = query(
      collection(db, 'notifications'),
      where('recipientUid', '==', user.uid),
      limit(50),
    );

    const unsubscribe = onSnapshot(
      notificationsQuery,
      (snapshot) => {
        const liveItems: NotificationItem[] = snapshot.docs.map((snap) => {
          const data = snap.data() as Record<string, unknown>;
          const createdRaw = data.createdAt as
            | string
            | { toDate?: () => Date }
            | undefined;
          const createdAt =
            typeof createdRaw === 'string'
              ? createdRaw
              : createdRaw &&
                  typeof createdRaw === 'object' &&
                  typeof createdRaw.toDate === 'function'
                ? createdRaw.toDate().toISOString()
                : new Date().toISOString();

          return {
            id: typeof data.id === 'string' ? data.id : snap.id,
            recipientUid: String(data.recipientUid ?? user.uid),
            kind: (data.kind as NotificationKind) ?? 'admin_notice',
            title: String(data.title ?? ''),
            message: String(data.message ?? ''),
            ...(typeof data.relatedEntityId === 'string'
              ? { relatedEntityId: data.relatedEntityId }
              : {}),
            ...(typeof data.navigationTarget === 'string'
              ? {
                  navigationTarget:
                    data.navigationTarget as NotificationNavigationTarget,
                }
              : {}),
            ...(typeof data.dedupKey === 'string'
              ? { dedupKey: data.dedupKey }
              : {}),
            read: Boolean(data.read),
            createdAt,
          };
        });

        liveItems.sort(
          (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
        );
        setNotifications(liveItems);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'notifications');
        } catch {
          // Retain backend REST sync fallback on transient client error
        }
      },
    );

    return () => unsubscribe();
  }, [authReady, user?.uid]);

  useEffect(() => {
    if (!isAdmin || activeRoute !== 'admin') return;
    const controller = new AbortController();
    setHealthLoading(true);
    setHealthError(null);

    fetchSystemHealth(controller.signal)
      .then((data) => setHealth(data))
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setHealthError(
          err instanceof Error ? err.message : 'Unable to reach server API.',
        );
      })
      .finally(() => setHealthLoading(false));

    return () => controller.abort();
  }, [isAdmin, activeRoute]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveRoute(normalizeHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateTo = useCallback((route: AppRouteId) => {
    setActiveRoute(route);
    const targetHash = `#${route}`;
    if (window.location.hash !== targetHash) {
      window.history.pushState(null, '', targetHash);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  const unreadNotificationsCount = notifications.filter((n) => !n.read).length;

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-[#102421] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <AppShell
        activeRoute={activeRoute}
        onNavigate={navigateTo}
        unreadNotificationsCount={unreadNotificationsCount}
        isOffline={isOffline}
      >
        <Suspense fallback={<RouteLoadingFallback />}>
          {activeRoute === 'home' && (
            <HomePage
              onNavigate={navigateTo}
              reports={reports}
              notifications={notifications}
              loadingData={loadingUserData}
              dataError={userDataError}
            />
          )}

          {activeRoute === 'reports' && (
            <MyReportsPage
              reports={reports}
              loading={loadingUserData}
              error={userDataError}
              onNavigate={navigateTo}
              onReportsChanged={() => void loadUserData()}
            />
          )}

          {activeRoute === 'report-lost' && (
            <ReportLostPage
              onNavigate={navigateTo}
              onReportCreated={() => void loadUserData()}
            />
          )}

          {activeRoute === 'report-found' && (
            <ReportFoundPage
              onNavigate={navigateTo}
              onReportCreated={() => void loadUserData()}
            />
          )}

          {activeRoute === 'matches' && (
            <MatchesPage
              reports={reports}
              onNavigate={navigateTo}
              onWorkspaceChanged={() => void loadUserData()}
            />
          )}

          {activeRoute === 'notifications' && (
            <NotificationsPage
              notifications={notifications}
              loading={loadingUserData}
              error={userDataError}
              onNavigate={navigateTo}
              onNotificationsChanged={() => void loadUserData()}
            />
          )}

          {activeRoute === 'profile' && <ProfilePage onNavigate={navigateTo} />}

          {activeRoute === 'admin' && (
            <AdminDashboardPage
              health={health}
              healthLoading={healthLoading}
              healthError={healthError}
            />
          )}
        </Suspense>
      </AppShell>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ReclaimRouter />
      </AuthProvider>
    </ErrorBoundary>
  );
}
