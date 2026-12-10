import { LogIn, LogOut, Mail, Shield, User } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { APP_SUPPORT } from '../../shared/constants/support.ts';
import type { AppRouteId } from '../../shared/types/navigation.ts';

interface ProfilePageProps {
  onNavigate: (route: AppRouteId) => void;
}

export function ProfilePage({ onNavigate }: ProfilePageProps) {
  const {
    user,
    isAdmin,
    authReady,
    signingIn,
    authError,
    signInWithGoogle,
    signOutUser,
  } = useAuth();

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-[#102421]">Profile</h1>
        <p className="text-sm text-[#4A615D]">
          Manage your sign-in and get help if you need assistance.
        </p>
      </div>

      {authError ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          {authError}
        </div>
      ) : null}

      {/* Account Card */}
      <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-5">
        {!authReady ? (
          <p className="text-sm text-[#4A615D]">Checking your session…</p>
        ) : user ? (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#E9F5F3] text-[#087F73]">
                <User className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-base font-semibold text-[#102421]">
                  {user.displayName || 'Reclaim AI User'}
                </p>
                <p className="truncate text-sm text-[#4A615D]">{user.email}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void signOutUser()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#CBD7D3] bg-white px-4 py-2.5 text-sm font-medium text-[#102421] hover:bg-[#F7F9F8] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              <LogOut className="h-4 w-4 text-[#4A615D]" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#102421]">
                Sign in with Google
              </h2>
              <p className="text-sm text-[#4A615D]">
                Your reports and photos stay linked privately to your account.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={signingIn}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] disabled:opacity-60 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>{signingIn ? 'Signing in…' : 'Sign in with Google'}</span>
            </button>
          </div>
        )}
      </section>

      {/* Help & Support */}
      <section className="rounded-2xl border border-[#DCE4E1] bg-white p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-[#087F73]" aria-hidden="true" />
          <h2 className="text-base font-semibold text-[#102421]">Help &amp; support</h2>
        </div>
        <p className="text-sm text-[#4A615D]">
          Questions about a report, verification, or collecting a found item? Reach out to our team.
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
          <a
            href={APP_SUPPORT.mailtoHref}
            className="font-medium text-[#087F73] hover:underline underline-offset-4"
          >
            {APP_SUPPORT.email}
          </a>
          <span className="text-xs text-[#4A615D]">{APP_SUPPORT.supportHours}</span>
        </div>
      </section>

      {/* Admin Access Entry — Strictly gated to verified administrators */}
      {isAdmin ? (
        <section className="rounded-2xl border border-[#CBE6E1] bg-[#E9F5F3]/50 p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Shield className="mt-0.5 h-5 w-5 shrink-0 text-[#087F73]" aria-hidden="true" />
            <div className="space-y-0.5">
              <h2 className="text-base font-semibold text-[#102421]">
                Administrator oversight
              </h2>
              <p className="text-sm text-[#4A615D]">
                Review system counts, manage admin access, and inspect diagnostics.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="min-h-[44px] rounded-xl bg-[#087F73] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#06665C] whitespace-nowrap shrink-0"
          >
            Open Admin Panel
          </button>
        </section>
      ) : null}
    </div>
  );
}
