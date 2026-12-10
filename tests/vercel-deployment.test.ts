import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import handler from '../api/[...path].ts';
import { createFirestoreServiceAccountTokenProvider } from '../src/server/auth/firestoreServiceToken.ts';

test('Vercel API entry serves Firebase configuration and JSON API responses without Vite', async (t) => {
  const server = handler.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const health = await fetch(origin + '/api/v1/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).data.capabilities.firebaseConfigPresent, true);

  const missing = await fetch(origin + '/api/v1/missing');
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type') ?? '', /^application\/json/);
  const protectedResponse = await fetch(origin + '/api/v1/reports');
  assert.equal(protectedResponse.status, 401);

  const invalid = await fetch(origin + '/api/v1/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'INVALID_JSON');
});

test('Vercel service-account authorization signs a datastore-scoped assertion and caches the exchange', async (t) => {
  const email = 'fixture@example.invalid';
  const endpoint = 'https://oauth2.googleapis.com/token';
  const pair = await generateKeyPair('RS256', { extractable: true });
  const privateKey = (await exportPKCS8(pair.privateKey)).replace(/\n/g, '\\n');
  const request = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, endpoint);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    const form = new URLSearchParams(options.body as URLSearchParams);
    assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    const { payload } = await jwtVerify(form.get('assertion') ?? '', pair.publicKey, {
      issuer: email,
      audience: endpoint,
      algorithms: ['RS256'],
    });
    assert.equal(payload.scope, 'https://www.googleapis.com/auth/datastore');
    return Response.json({ access_token: 'test-only', expires_in: 3600 });
  });
  const token = createFirestoreServiceAccountTokenProvider(email, privateKey);
  assert.deepEqual(await Promise.all([token(), token()]), ['test-only', 'test-only']);
  assert.equal(await token(), 'test-only');
  await assert.rejects(createFirestoreServiceAccountTokenProvider(email, undefined)());
  assert.equal(request.mock.callCount(), 1);
});
