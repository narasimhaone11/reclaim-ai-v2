import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFirestoreServiceTokenProvider } from '../src/server/auth/firestoreServiceToken.ts';
import { isInvestigationActive, isInvestigationStale } from '../src/shared/utils/investigationStatus.ts';
import type { Investigation } from '../src/shared/types/domain.ts';

test('metadata token requests are coalesced and reused', async (t) => {
  const getToken = createFirestoreServiceTokenProvider();
  const request = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.match(url, /^http:\/\/metadata\.google\.internal\//);
    assert.equal(new Headers(options.headers).get('Metadata-Flavor'), 'Google');
    assert.equal(options.redirect, 'error');
    return Response.json({ access_token: 'test-only', expires_in: 3600 });
  });
  assert.deepEqual(await Promise.all([getToken(), getToken()]), ['test-only', 'test-only']);
  assert.equal(await getToken(), 'test-only');
  assert.equal(request.mock.callCount(), 1);
});

test('a rejected or invalid metadata response does not cache a credential', async (t) => {
  const getToken = createFirestoreServiceTokenProvider();
  const responses = [
    new Response(null, { status: 403 }),
    Response.json({ access_token: 'test-only' }),
    Response.json({ access_token: 'test-recovered', expires_in: 3600 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift()!);
  await assert.rejects(getToken());
  await assert.rejects(getToken());
  assert.equal(await getToken(), 'test-recovered');
});

test('interrupted active investigations can be retried after their last update ages out', () => {
  const job: Investigation = {
    id: 'job_example',
    triggerReportId: 'rep_example',
    triggerReportType: 'lost',
    status: 'searching',
    startedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    candidatesEvaluated: 0,
    topMatchScore: null,
  };
  assert.equal(isInvestigationActive(job), true);
  assert.equal(isInvestigationStale(job), true);
  assert.equal(isInvestigationStale({ ...job, completedAt: new Date().toISOString() }), false);
  assert.equal(isInvestigationStale({ ...job, status: 'no_match_yet' }), false);
});
