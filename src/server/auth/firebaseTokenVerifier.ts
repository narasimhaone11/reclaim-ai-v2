import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface VerifiedFirebaseToken {
  uid: string;
  email: string | undefined;
  emailVerified: boolean;
  displayName: string | undefined;
}

export type TokenVerifier = (idToken: string) => Promise<VerifiedFirebaseToken>;

const FIREBASE_JWKS_URL = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
);

const remoteJwks = createRemoteJWKSet(FIREBASE_JWKS_URL);

export function createFirebaseTokenVerifier(projectId: string): TokenVerifier {
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  return async (idToken: string): Promise<VerifiedFirebaseToken> => {
    const { payload } = await jwtVerify(idToken, remoteJwks, {
      audience: projectId,
      issuer: expectedIssuer,
      algorithms: ['RS256'],
    });

    if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
      throw new Error('Firebase ID token missing valid subject (uid).');
    }

    const email =
      typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined;
    const emailVerified = payload.email_verified === true;
    const displayName =
      typeof payload.name === 'string' ? payload.name.trim() : undefined;

    return {
      uid: payload.sub,
      email,
      emailVerified,
      displayName,
    };
  };
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/.exec(
    authorizationHeader.trim(),
  );
  return match ? match[1] : null;
}
