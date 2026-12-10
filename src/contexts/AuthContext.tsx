import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase.ts';
import { fetchAuthSession } from '../services/apiClient.ts';
import type { UserRole } from '../shared/constants/domain.ts';
import type { UserProfile } from '../shared/types/domain.ts';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  role: UserRole | null;
  isAdmin: boolean;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let generation = 0;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      const current = ++generation;
      const isCurrent = () => active && current === generation;
      setAuthReady(false);
      setProfile(null);
      setRole(null);
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setRole(null);
        setAuthReady(true);
        return;
      }

      try {
        setAuthError(null);
        const idToken = await nextUser.getIdToken();
        const session = await fetchAuthSession(
          idToken,
          nextUser.displayName ?? undefined,
        );
        if (!isCurrent()) return;
        setProfile(session.profile);
        setRole(session.actor.role);
      } catch (err) {
        if (!isCurrent()) return;
        setProfile(null);
        setRole(null);
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Unable to verify authentication session.',
        );
      } finally {
        if (isCurrent()) setAuthReady(true);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      setAuthError(
        code === 'auth/unauthorized-domain'
          ? 'Google sign-in is unavailable on this address. Ask the project administrator to authorize it in Firebase.'
          : code === 'auth/popup-blocked'
            ? 'Allow pop-ups for this site, then try signing in again.'
            : code === 'auth/popup-closed-by-user'
              ? 'The sign-in window was closed. Try signing in again.'
              : 'Google sign-in did not complete. Please try again.',
      );
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
  }, []);

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        role,
        isAdmin: role === 'admin',
        authReady,
        signingIn,
        authError,
        signInWithGoogle,
        signOutUser,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
