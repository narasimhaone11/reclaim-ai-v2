import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../src/server/app.ts';
import { loadServerConfig } from '../src/server/config/env.ts';
import { FirestorePersistenceService } from '../src/server/repositories/firestorePersistence.ts';
import { encodeFirestoreValue, FirestoreRestClient, FirestoreRestError } from '../src/server/repositories/firestoreRestClient.ts';
import { GeminiUnavailableError, LiveGeminiInvestigationService } from '../src/server/services/geminiService.ts';

const project = 'demo-reclaim';
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function emulatorUser(label: string) {
  const sub = crypto.randomUUID();
  const email = `${label}-${sub}@reclaim.example`;
  const postBody = new URLSearchParams({
    providerId: 'google.com',
    id_token: JSON.stringify({ sub, email, email_verified: true }),
  });
  const res = await fetch(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestUri: 'http://localhost', postBody: String(postBody), returnSecureToken: true }),
    },
  );
  assert.equal(res.status, 200);
  const { localId, idToken, emailVerified } = await res.json();
  assert.equal(emailVerified, true);
  assert.ok(localId && idToken);
  // The local Auth emulator issues unsigned tokens. Pad the empty signature
  // to exercise the application's Bearer syntax check with the injected verifier.
  const token = String(idToken).endsWith('.') ? `${idToken}emulator` : String(idToken);
  return { uid: String(localId), token, email, emailVerified, displayName: label };
}

test('Firestore emulator persists reports and completes an authorized, single-use recovery', {
  skip: process.env.RECLAIM_FIREBASE_EMULATOR_TEST !== '1',
  timeout: 45_000,
}, async (t) => {
  const [owner, finder] = await Promise.all([emulatorUser('owner'), emulatorUser('finder')]);
  const origin = 'http://127.0.0.1:8180';
  const client = new FirestoreRestClient(project, '(default)', origin, async () => 'owner');
  let simulateOutage = false;
  class GeminiForEmulator extends LiveGeminiInvestigationService {
    override isConfigured() { return simulateOutage; }
    override async analyzeItemPhotos(): ReturnType<LiveGeminiInvestigationService['analyzeItemPhotos']> {
      throw new GeminiUnavailableError('Gemini rejected the request (HTTP 429).');
    }
  }

  const app = await createApp({ ...loadServerConfig(), isProduction: true }, {
    persistence: new FirestorePersistenceService(client),
    geminiService: new GeminiForEmulator(),
    verifyToken: async (token) => {
      const account = [owner, finder].find((user) => user.token === token);
      if (!account) throw new Error('Unknown emulator token');
      return account;
    },
  });
  const server = app.listen(0, '127.0.0.1');
  const createdReports: { id: string; token: string }[] = [];
  t.after(async () => {
    try {
      await Promise.all(createdReports.map(({ id, token }) =>
        call(token, `/reports/${id}/close`, {}).then(async (response) => {
          await response.text();
          assert.ok([200, 409].includes(response.status), 'Close this test run’s emulator report');
        }),
      ));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

  const call = (token: string, path: string, body?: unknown, key?: string) =>
    fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function json(response: Response, status: number) {
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    assert.equal(payload.ok, true, JSON.stringify(payload));
    return payload.data;
  }

  async function waitForJob(token: string, id: string) {
    assert.ok(id, 'Expected a scheduled job');
    for (let n = 0; n < 45; n++) {
      const { agentJobs } = await json(await call(token, '/agent-jobs'), 200);
      const job = agentJobs.find((entry: { id: string }) => entry.id === id);
      if (job && !['pending', 'analyzing', 'searching'].includes(job.status)) {
        assert.notEqual(job.status, 'retry_required', JSON.stringify(job));
        return job;
      }
      await delay(400);
    }
    assert.fail('Investigation did not finish');
  }

  await json(await call(owner.token, '/auth/me'), 200);
  await json(await call(finder.token, '/auth/me'), 200);
  const scenario = {
    title: 'boAt Airdopes 141',
    categoryHint: 'electronics',
    location: { venueLabel: 'College Library', campusZone: 'Library', cityOrArea: 'Campus' },
  };
  const lost = await json(await call(owner.token, '/reports', {
    ...scenario,
    type: 'lost',
    occurredAt: new Date().toISOString().slice(0, 10) + 'T10:30:00.000Z',
    description: 'Black wireless earbuds with a charging case, possibly left on a library desk.',
    structuredAttributes: { brand: 'boAt', model: 'Airdopes 141', primaryColors: ['Matte Black'] },
    confidentialClues: [{
      promptHint: 'Private identifying detail',
      secretDetail: 'Small white scratch near the charging port and a blue ink mark inside the lid.',
    }],
  }, crypto.randomUUID()), 201);
  createdReports.push({ id: lost.report.id, token: owner.token });
  assert.deepEqual(lost.report.privateMediaIds, []);
  await waitForJob(owner.token, lost.investigationId);

  const { mediaId } = await json(await call(finder.token, '/media', {
    fileName: 'test-fixture.png', mimeType: 'image/png', base64Data: image,
  }), 201);
  const fallback = await json(await call(finder.token, '/ai/analyze-media', { mediaIds: [mediaId] }), 200);
  assert.equal(fallback.fallbackRequired, true);
  assert.equal(fallback.analysis, null);
  simulateOutage = true;
  const outage = await json(await call(finder.token, '/ai/analyze-media', { mediaIds: [mediaId] }), 200);
  assert.equal(outage.fallbackRequired, true);
  assert.equal(outage.analysis, null);
  simulateOutage = false;

  assert.equal((await call(owner.token, `/media/${mediaId}`)).status, 403);

  const foundInput = {
    ...scenario,
    type: 'found',
    occurredAt: new Date().toISOString().slice(0, 10) + 'T11:30:00.000Z',
    description: 'Black boAt wireless earbuds found on a reading table.',
    storageLocation: 'Security Office',
    structuredAttributes: { brand: 'boAt', model: 'Airdopes 141', primaryColors: ['Black'] },
    privateMediaIds: [mediaId],
    confidentialClues: [{
      promptHint: 'Private identifying detail',
      secretDetail: 'Whitish scuff beside the charging socket and a small blue pen mark inside the case lid.',
    }],
  };
  const key = crypto.randomUUID();
  const submissionStarted = performance.now();
  const responses = await Promise.all([
    call(finder.token, '/reports', foundInput, key),
    call(finder.token, '/reports', foundInput, key),
  ]);
  assert.deepEqual(responses.map((res) => res.status).sort(), [200, 201]);
  const [found, replay] = await Promise.all(responses.map((res) => json(res, res.status)));
  createdReports.push({ id: found.report.id, token: finder.token });
  assert.equal(found.report.id, replay.report.id);
  assert.equal(found.privateEvidenceId, replay.privateEvidenceId);
  assert.equal(found.investigationId, replay.investigationId);
  await waitForJob(finder.token, found.investigationId);
  t.diagnostic(`Concurrent found submission through completed matching: ${Math.round(performance.now() - submissionStarted)} ms`);

  const { reports } = await json(await call(finder.token, '/reports'), 200);
  assert.deepEqual(reports.map((report: { id: string }) => report.id), [found.report.id]);
  assert.deepEqual(reports[0].privateMediaIds, [mediaId]);
  const protectedEvidence = await call(owner.token, `/reports/${found.report.id}/private-evidence`);
  assert.equal(protectedEvidence.status, 403);
  const ownEvidence = await json(await call(finder.token, `/reports/${found.report.id}/private-evidence`), 200);
  assert.equal(ownEvidence.evidence[0].clueSecrets[0], foundInput.confidentialClues[0].secretDetail);

  const { matches } = await json(await call(owner.token, '/matches'), 200);
  const match = matches.find((entry: { lostReportId: string; foundReportId: string }) =>
    entry.lostReportId === lost.report.id && entry.foundReportId === found.report.id);
  assert.ok(match, 'Expected the two scenario reports to match');
  const { notifications } = await json(await call(owner.token, '/notifications'), 200);
  assert.ok(notifications.some((notification: { relatedEntityId: string; kind: string }) =>
    notification.relatedEntityId === match.id && notification.kind === 'match_found'),
  'Expected a matching notification for the owner');
  assert.doesNotMatch(JSON.stringify({ matches, notifications }), /pen mark inside|scratch near/);

  const { claim } = await json(await call(owner.token, `/matches/${match.id}/claims`, {}), 201);
  assert.doesNotMatch(JSON.stringify(claim.questions), /pen mark|charging socket/);
  assert.equal((await call(finder.token, `/claims/${claim.id}/approve`, {})).status, 409);
  const answers = claim.questions.map((question: { questionId: string }) => ({
    questionId: question.questionId,
    answer: 'Whitish scuff beside the charging socket and a small blue pen mark inside the case lid.',
  }));
  await json(await call(owner.token, `/claims/${claim.id}/submit`, { answers }), 200);
  assert.equal((await call(owner.token, `/claims/${claim.id}/approve`, {})).status, 403);
  const { recovery } = await json(await call(finder.token, `/claims/${claim.id}/approve`, {}), 200);
  assert.equal(recovery.status, 'authorized');
  assert.equal(recovery.recoveryCode, undefined);
  const { recoveries } = await json(await call(owner.token, '/recoveries'), 200);
  const { recoveryCode } = recoveries.find((entry: { id: string }) => entry.id === recovery.id);
  assert.match(recoveryCode, /^\d{6}$/);

  await assert.rejects(
    fetch(origin + `/v1/projects/${project}/databases/(default)/documents:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [{
      update: {
        name: client.documentPath('recoveries', recovery.id),
        fields: { confirmedByFinderAt: encodeFirestoreValue(new Date().toISOString()) },
      },
      updateMask: { fieldPaths: ['confirmedByFinderAt'] },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: true },
      }] }),
    }).then(async (response) => {
      const payload = await response.json();
      if (!response.ok) throw new FirestoreRestError(response.status, payload.error.status, 'Denied');
    }),
    (error) => error instanceof FirestoreRestError && error.statusCode === 403,
  );

  const verify = `/recoveries/${recovery.id}/verify-code`;
  const attempts = await Promise.all([
    call(finder.token, verify, { recoveryCode }),
    call(finder.token, verify, { recoveryCode }),
  ]);
  assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
  const { recovery: completed } = await json(
    await call(owner.token, `/recoveries/${recovery.id}/confirm`, {}), 200,
  );
  assert.equal(completed.status, 'completed');

});

test('live Gemini accepts an image and returns structured item data', {
  skip: process.env.RECLAIM_LIVE_GEMINI_TEST !== '1' || !new LiveGeminiInvestigationService().isConfigured(),
  timeout: 60_000,
}, async () => {
  const gemini = new LiveGeminiInvestigationService();
  const result = await gemini.analyzeItemPhotos([{ mimeType: 'image/png', base64Data: image }]);
  assert.ok(result.itemName);
  assert.ok(Array.isArray(result.unknownAttributes));
});
