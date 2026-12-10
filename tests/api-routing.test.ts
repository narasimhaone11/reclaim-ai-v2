import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { loadServerConfig } from '../src/server/config/env.ts';
import { fetchApiJson } from '../src/services/apiResponse.ts';

test('production API requests receive JSON before the SPA fallback', async (t) => {
  const app = await createApp({ ...loadServerConfig(), isProduction: true });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  for (const [method, path, status, code] of [
    ['GET', '/api/v1/unknown', 404, 'ROUTE_NOT_FOUND'],
    ['GET', '/api/not-versioned', 404, 'ROUTE_NOT_FOUND'],
    ['POST', '/api/v1/reports', 401, 'UNAUTHENTICATED'],
    ['POST', '/api/v1/media', 401, 'UNAUTHENTICATED'],
    ['POST', '/api/v1/ai/analyze-media', 401, 'UNAUTHENTICATED'],
  ] as const) {
    const response = await fetch(base + path, { method, headers: { Accept: 'text/html' } });
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'private, no-store', path);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    assert.equal((await response.json()).error.code, code);
  }

  const malformed = await fetch(base + '/api/v1/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"bad"',
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, 'INVALID_JSON');
  const health = await fetch(base + '/api/v1/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).data.service, 'reclaim-ai-api');
});

test('API client handles HTML, malformed JSON, empty bodies, and application errors', async (t) => {
  const cases = [
    new Response('<html>Proxy error</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
    new Response('{broken', { headers: { 'Content-Type': 'application/json' } }),
    new Response(null, { status: 204 }),
    Response.json(null),
  ];
  for (const response of cases) {
    t.mock.method(globalThis, 'fetch', async () => response);
    await assert.rejects(fetchApiJson('/api/v1/reports', {}), /unexpected response/);
    t.mock.restoreAll();
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { ok: false, error: { message: 'Please sign in again.' } }, { status: 401 },
  ));
  await assert.rejects(fetchApiJson('/api/v1/reports', {}), /Please sign in again/);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(fetchApiJson('/api/v1/reports', {}), /Could not connect/);
});
