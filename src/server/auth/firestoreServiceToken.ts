import { importPKCS8, SignJWT } from 'jose';

interface ServiceToken {
  access_token?: string;
  expires_in?: number;
}

function cacheServiceToken(request: () => Promise<Response>): () => Promise<string> {
  let cached: { token: string; expiresAt: number } | undefined;
  let pending: Promise<string> | undefined;

  return async () => {
    if (cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;

    pending ??= Promise.resolve().then(request).then(async (response) => {
      if (!response.ok) throw new Error('Service identity was rejected.');
      const token: ServiceToken = await response.json();
      if (typeof token.access_token !== 'string' || !token.access_token ||
          typeof token.expires_in !== 'number' || !Number.isFinite(token.expires_in) ||
          token.expires_in <= 0) {
        throw new Error('Service identity returned an invalid token.');
      }
      cached = { token: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
      return cached.token;
    }).finally(() => { pending = undefined; });

    return pending;
  };
}

export function createFirestoreServiceTokenProvider(): () => Promise<string> {
  return cacheServiceToken(() => fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    {
      headers: { 'Metadata-Flavor': 'Google' },
      redirect: 'error',
      signal: AbortSignal.timeout(3_000),
    },
  ));
}

/** Exchange a server-only service-account assertion for a short-lived token outside GCP. */
export function createFirestoreServiceAccountTokenProvider(
  email: string | undefined,
  privateKey: string | undefined,
): () => Promise<string> {
  const endpoint = 'https://oauth2.googleapis.com/token';

  return cacheServiceToken(async () => {
    if (!email?.trim() || !privateKey?.trim()) {
      throw new Error('Firestore service account credentials are missing.');
    }

    const key = await importPKCS8(privateKey.trim().replace(/\\n/g, '\n'), 'RS256');
    const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/datastore' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(email.trim())
      .setAudience(endpoint)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key);
    return fetch(endpoint, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
  });
}
