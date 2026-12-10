import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSystemHealthPayload } from '../src/server/routes/health.routes.ts';

describe('buildSystemHealthPayload', () => {
  it('returns real runtime capability metadata without leaking secret values', () => {
    const payload = buildSystemHealthPayload();

    assert.equal(payload.service, 'reclaim-ai-api');
    assert.equal(payload.status, 'ready');
    assert.equal(payload.capabilities.currentPhase, 8);
    assert.equal(payload.capabilities.firebaseConfigPresent, true);
    assert.equal(typeof payload.capabilities.geminiApiConfigured, 'boolean');
    assert.equal(payload.capabilities.nodeVersion, process.version);
    assert.ok(!Number.isNaN(Date.parse(payload.timestamp)));
  });
});
