import type { ReactNode } from 'react';
import {
  Bell,
  ClipboardList,
  Home,
  Shield,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { APP_SUPPORT } from '../../shared/constants/support.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';
import { ReclaimLogo } from '../ui/ReclaimLogo.tsx';

interface AppShellProps {
  activeRoute: AppRouteId;
  onNavigate: (route: AppRouteId) => void;
  unreadNotificationsCount: number;
  isOffline?: boolean;
  children: ReactNode;
}

export function AppShell({
  activeRoute,
  onNavigate,
  unreadNotificationsCount,
  isOffline = false,
  children,
}: AppShellProps) {
  const { user, isAdmin } = useAuth();

  const navItems: { id: AppRouteId; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'reports', label: 'My Reports', icon: ClipboardList },
    { id: 'matches', label: 'Matches', icon: Sparkles },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  if (isAdmin) {
    navItems.push({ id: 'admin', label: 'Admin', icon: Shield });
  }

  const initials = user?.displayName
    ? user.displayName
        .split(' ')
        .map((part) => part[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : null;

  return (
    <div className="min-h-screen flex flex-col overflow-x-hidden bg-[#F7F9F8] text-[#102421]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-[#102421] focus:outline-2 focus:outline-[#087F73]"
      >
        Skip to main content
      </a>
      {/* Compact Header */}
      <header className="sticky top-0 z-30 border-b border-[#DCE4E1] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <a
            href="#home"
            onClick={(event) => {
              event.preventDefault();
              onNavigate('home');
            }}
            className="inline-flex items-center gap-2 text-base font-bold tracking-tight text-[#102421] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#087F73]"
          >
            <ReclaimLogo size={24} />
            <span>Reclaim AI</span>
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {navItems.map(({ id, label }) => {
              const active =
                activeRoute === id ||
                (id === 'home' &&
                  (activeRoute === 'report-lost' || activeRoute === 'report-found'));
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onNavigate(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`py-2 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#087F73] ${
                    active
                      ? 'text-[#087F73] font-semibold underline underline-offset-8 decoration-2'
                      : 'text-[#4A615D] hover:text-[#102421] hover:underline underline-offset-8'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              aria-label={
                unreadNotificationsCount > 0
                  ? `Notifications (${unreadNotificationsCount} unread)`
                  : 'Notifications'
              }
              aria-current={activeRoute === 'notifications' ? 'page' : undefined}
              className={`relative inline-flex h-11 w-11 items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73] ${
                activeRoute === 'notifications'
                  ? 'bg-[#E9F5F3] text-[#087F73]'
                  : 'text-[#4A615D] hover:bg-[#EDF2F0] hover:text-[#102421]'
              }`}
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              {unreadNotificationsCount > 0 ? (
                <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#087F73] px-1 font-mono text-[10px] font-semibold text-white">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => onNavigate('profile')}
              aria-label={user ? `Profile (${user.displayName ?? user.email})` : 'Profile'}
              aria-current={activeRoute === 'profile' ? 'page' : undefined}
              className={`inline-flex h-11 min-w-[44px] items-center justify-center rounded-xl px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73] ${
                activeRoute === 'profile'
                  ? 'bg-[#E9F5F3] text-[#087F73]'
                  : 'text-[#102421] hover:bg-[#EDF2F0]'
              }`}
            >
              {initials ? (
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#087F73] text-xs font-semibold text-white">
                  {initials}
                </span>
              ) : (
                <User className="h-5 w-5 text-[#4A615D]" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      {isOffline ? (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-[#F3D8A8] bg-[#FFFBEB] px-4 py-2 text-center text-xs font-medium text-[#92400E]"
        >
          You appear to be offline. Reconnect to submit reports or refresh live matches.
        </div>
      ) : null}

      {/* Main Content */}
      <main id="main-content" tabIndex={-1} className="flex-1 px-4 py-6 pb-24 sm:px-6 sm:py-8 md:pb-12">
        <div className="mx-auto max-w-4xl">{children}</div>
      </main>

      {/* Quiet Footer */}
      <footer className="hidden md:block border-t border-[#DCE4E1] bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-4 text-xs text-[#4A615D]">
          <span>Reclaim AI</span>
          <span>
            Need help?{' '}
            <a
              href={APP_SUPPORT.mailtoHref}
              className="font-medium text-[#087F73] hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              {APP_SUPPORT.email}
            </a>
          </span>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#DCE4E1] bg-white/95 backdrop-blur-sm md:hidden"
      >
        <div
          className={`grid h-16 items-center ${
            navItems.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
          }`}
        >
          {navItems.map(({ id, label, icon: Icon }) => {
            const active =
              activeRoute === id ||
              (id === 'home' &&
                (activeRoute === 'report-lost' || activeRoute === 'report-found'));
            return (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#087F73] ${
                  active ? 'text-[#087F73]' : 'text-[#4A615D] hover:text-[#102421]'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="truncate max-w-full">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
