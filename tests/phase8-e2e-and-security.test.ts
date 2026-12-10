import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { InvestigationAgent } from '../src/server/agents/investigationAgent.ts';
import { deterministicScorePair } from '../src/server/agents/matchingAgent.ts';
import type { TokenVerifier } from '../src/server/auth/firebaseTokenVerifier.ts';
import { errorHandlerMiddleware } from '../src/server/middleware/errorHandler.ts';
import { defaultRateLimiter } from '../src/server/middleware/rateLimit.ts';
import { requestContextMiddleware } from '../src/server/middleware/requestContext.ts';
import { FirestorePersistenceService } from '../src/server/repositories/firestorePersistence.ts';
import {
  decodeFirestoreValue,
  type FirestoreFilter,
  type FirestoreRestClient,
  type FirestoreRestWrite,
} from '../src/server/repositories/firestoreRestClient.ts';
import { createApiRouter } from '../src/server/routes/index.ts';
import {
  getGeminiTelemetrySnapshot,
  LiveGeminiInvestigationService,
  type GeminiInvestigationService,
} from '../src/server/services/geminiService.ts';
import type {
  MatchingProfileRecord,
  Report,
} from '../src/shared/types/domain.ts';

class Phase8MemoryFirestore {
  public readonly docs = new Map<string, Record<string, unknown>>();

  public documentPath(collection: string, docId: string): string {
    return `projects/test-proj/databases/test-db/documents/${collection}/${docId}`;
  }

  public async getDocument<T>(collection: string, docId: string): Promise<T | null> {
    const found = this.docs.get(`${collection}/${docId}`);
    return found ? (structuredClone(found) as T) : null;
  }

  public async commitWrites(writes: FirestoreRestWrite[]): Promise<void> {
    for (const write of writes) {
      const parts = write.update.name.split('/');
      const docId = parts.pop()!;
      const collection = parts.pop()!;
      const key = `${collection}/${docId}`;
      if (write.currentDocument?.exists === false && this.docs.has(key)) {
        throw new Error(`ALREADY_EXISTS: ${key}`);
      }
      if (write.currentDocument?.exists === true && !this.docs.has(key)) {
        throw new Error(`NOT_FOUND: ${key}`);
      }
    }

    const nowIso = new Date().toISOString();
    for (const write of writes) {
      const parts = write.update.name.split('/');
      const docId = parts.pop()!;
      const collection = parts.pop()!;
      const key = `${collection}/${docId}`;
      const record: Record<string, unknown> = {};
      for (const [k, fv] of Object.entries(write.update.fields)) {
        record[k] = decodeFirestoreValue(fv);
      }
      for (const tr of write.updateTransforms ?? []) {
        if (tr.setToServerValue === 'REQUEST_TIME') {
          record[tr.fieldPath] = nowIso;
        }
      }
      this.docs.set(key, record);
    }
  }

  private matchesFilter(doc: Record<string, unknown>, filter: FirestoreFilter): boolean {
    const field = filter.fieldFilter.field.fieldPath;
    const val = decodeFirestoreValue(filter.fieldFilter.value);
    if (filter.fieldFilter.op === 'IN' && Array.isArray(val)) {
      return val.includes(doc[field]);
    }
    return doc[field] === val;
  }

  public async runQuery<T>(
    collection: string,
    _idToken: string,
    options: {
      where?: FirestoreFilter;
      compositeFilters?: FirestoreFilter[];
      compositeOp?: 'AND' | 'OR';
      limit?: number;
    } = {},
  ): Promise<T[]> {
    const results: T[] = [];
    for (const [key, doc] of this.docs.entries()) {
      if (!key.startsWith(`${collection}/`)) continue;
      if (options.where && !this.matchesFilter(doc, options.where)) continue;
      if (options.compositeFilters && options.compositeFilters.length > 0) {
        const op = options.compositeOp ?? 'AND';
        const ok =
          op === 'OR'
            ? options.compositeFilters.some((f) => this.matchesFilter(doc, f))
            : options.compositeFilters.every((f) => this.matchesFilter(doc, f));
        if (!ok) continue;
      }
      results.push(structuredClone(doc) as T);
      if (options.limit && results.length >= options.limit) break;
    }
    return results;
  }
}

const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Phase 08 Security Hardening, Rate Limiting, Caching & Live AI Gate', () => {
  let server: http.Server;
  let baseUrl = '';
  let dbStub: Phase8MemoryFirestore;
  let persistence: FirestorePersistenceService;
  let signUserToken: (uid: string, email: string) => Promise<string>;
  let geminiInvestigateCalls = 0;

  before(async () => {
    defaultRateLimiter.clearAll();
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    signUserToken = async (uid: string, email: string) =>
      new SignJWT({ email, email_verified: true })
        .setProtectedHeader({ alg: 'RS256', kid: 'phase8-key' })
        .setSubject(uid)
        .setIssuer('https://securetoken.google.com/test-proj')
        .setAudience('test-proj')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(privateKey);

    const verifyToken: TokenVerifier = async (token) => {
      const { payload } = await jwtVerify(token, publicKey, {
        issuer: 'https://securetoken.google.com/test-proj',
        audience: 'test-proj',
      });
      return {
        uid: String(payload.sub),
        email: typeof payload.email === 'string' ? payload.email : undefined,
        displayName: typeof payload.name === 'string' ? payload.name : undefined,
        emailVerified: payload.email_verified === true,
      };
    };

    dbStub = new Phase8MemoryFirestore();
    persistence = new FirestorePersistenceService(
      dbStub as unknown as FirestoreRestClient,
    );

    const geminiStub: GeminiInvestigationService = {
      isConfigured: () => true,
      analyzeItemPhotos: async () => ({
        itemName: 'Stainless Bottle',
        canonicalCategory: 'accessories',
        brand: 'HydroFlask',
        model: 'Standard',
        primaryColors: ['blue'],
        secondaryColors: [],
        materials: ['steel'],
        shapeAndSize: 'medium cylinder',
        physicalCondition: 'good',
        distinctiveMarks: ['mountain sticker'],
        structuredDescription: 'Blue HydroFlask stainless bottle with mountain sticker.',
        unknownAttributes: [],
      }),
      extractReportSemanticProfile: async (input) => ({
        itemName: input.title,
        canonicalCategory: input.categoryHint,
        brand: 'HydroFlask',
        model: 'Standard',
        primaryColors: ['blue'],
        secondaryColors: [],
        materials: ['steel'],
        shapeAndSize: 'medium cylinder',
        physicalCondition: 'good',
        distinctiveMarks: ['mountain sticker'],
        structuredDescription: input.description,
        unknownAttributes: [],
      }),
      investigateCandidateMatch: async () => {
        geminiInvestigateCalls += 1;
        return {
          visualScore: 90,
          semanticScore: 92,
          spatialScore: 88,
          temporalScore: 92,
          distinctiveScore: 90,
          overallScore: 91,
          coverageScore: 90,
          confidenceLevel: 'strong_match',
          supportingSignals: ['Matching brand HydroFlask', 'Matching mountain sticker'],
          contradictions: [],
          missingEvidenceNotes: [],
          alternativeExplanations: 'Unlikely coincidental identical mark.',
          explainableSummary: 'Strong match on color, brand, and mountain sticker.',
        };
      },
      generateVerificationChallenge: async () => ({
        questions: [
          {
            questionId: 'q_1',
            prompt: 'What design is on the sticker near the base?',
            targetAspect: 'sticker design',
          },
        ],
        expectedSummary: 'Q1: mountain sticker',
      }),
      evaluateVerificationAnswers: async () => ({
        outcome: 'passed',
        assessmentOutcome: 'strong_supporting_evidence',
        recommendedAction: 'approve_ready',
        confidenceScore: 92,
        rationale: 'Submitted details are ready for review.',
        reviewerSummary: 'Accurate match to sealed evidence.',
        contradictionDetected: false,
        missingInformation: [],
      }),
    };

    const app = express();
    app.disable('x-powered-by');
    app.use(requestContextMiddleware);
    app.use(express.json({ limit: '16mb' }));
    app.use(
      '/api/v1',
      createApiRouter({
        verifyToken,
        persistence,
        geminiService: geminiStub,
        bootstrappedAdminEmail: 'admin@example.com',
      }),
    );
    app.use(errorHandlerMiddleware);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    defaultRateLimiter.clearAll();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('emits required iframe-safe security headers and avoids X-Frame-Options', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('x-request-id'));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(
      res.headers.get('permissions-policy'),
      'camera=(self), microphone=(), geolocation=()',
    );
    assert.equal(res.headers.get('x-frame-options'), null);
    assert.equal(res.headers.get('x-powered-by'), null);

    const payload = (await res.json()) as {
      ok: boolean;
      data: { capabilities: { currentPhase: number; geminiApiConfigured: boolean } };
    };
    assert.equal(payload.ok, true);
    assert.equal(payload.data.capabilities.currentPhase, 8);
  });

  it('sanitizes x-user-display-name whitespace/control chars and clamps length on /auth/me', async () => {
    const token = await signUserToken('p8_sanitize_user', 'clean@campus.edu');
    const dirtyName = 'Alex\t\t   Student   ' + 'X'.repeat(120);
    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-user-display-name': dirtyName,
      },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      data: { profile: { displayName: string } };
    };
    assert.equal(body.data.profile.displayName.includes('\t'), false);
    assert.equal(body.data.profile.displayName.includes('  '), false);
    assert.ok(body.data.profile.displayName.startsWith('Alex Student '));
    assert.ok(body.data.profile.displayName.length <= 80);
  });

  it('enforces per-user rate limits across media uploads, AI analysis, and report submissions', async () => {
    defaultRateLimiter.clearAll();
    const token = await signUserToken('p8_rate_user', 'rate@campus.edu');

    // Media upload limit: 20 per 5 min -> 21st gets 429
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${baseUrl}/api/v1/media`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileName: `bottle_${i + 1}.png`,
          mimeType: 'image/png',
          base64Data: VALID_1X1_PNG_BASE64,
        }),
      });
      assert.equal(res.status, 201, `Expected 201 on upload ${i + 1}`);
    }
    const blockedMedia = await fetch(`${baseUrl}/api/v1/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'bottle_21.png',
        mimeType: 'image/png',
        base64Data: VALID_1X1_PNG_BASE64,
      }),
    });
    assert.equal(blockedMedia.status, 429);

    // Report creation limit: 12 per 10 min -> 13th gets 429
    for (let i = 0; i < 12; i++) {
      const res = await fetch(`${baseUrl}/api/v1/reports`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'lost',
          title: `Test bottle #${i + 1}`,
          description: 'Lost a blue insulated bottle near the central library stairs.',
          categoryHint: 'accessories',
          location: {
            campusZone: 'Library',
            venueLabel: 'Main Library',
            cityOrArea: 'North Campus',
          },
          occurredAt: '2026-12-09T10:00:00.000Z',
          zeroPhotoReport: true,
          privateMediaIds: [],
          confidentialClues: [],
        }),
      });
      assert.equal(res.status, 201, `Expected 201 on report ${i + 1}`);
    }
    const blockedReport = await fetch(`${baseUrl}/api/v1/reports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Test bottle #13',
        description: 'Lost a blue insulated bottle near the central library stairs.',
        categoryHint: 'accessories',
        location: {
          campusZone: 'Library',
          venueLabel: 'Main Library',
          cityOrArea: 'North Campus',
        },
        occurredAt: '2026-12-09T10:00:00.000Z',
        zeroPhotoReport: true,
        privateMediaIds: [],
        confidentialClues: [],
      }),
    });
    assert.equal(blockedReport.status, 429);

    // AI analyze limit: 15 per 5 min -> 16th gets 429
    for (let i = 0; i < 15; i++) {
      const res = await fetch(`${baseUrl}/api/v1/ai/analyze-media`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mediaIds: ['med_missing_check'],
        }),
      });
      assert.equal(res.status, 404);
    }
    const blockedAi = await fetch(`${baseUrl}/api/v1/ai/analyze-media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mediaIds: ['med_missing_check'],
      }),
    });
    assert.equal(blockedAi.status, 429);

    defaultRateLimiter.clearAll();
  });

  it('reuses cached InvestigationAgent pair evaluations when timestamps are unchanged and re-evaluates when updated', async () => {
    geminiInvestigateCalls = 0;
    const lostProfile: MatchingProfileRecord = {
      id: 'prof_cache_lost',
      reportId: 'rep_cache_lost',
      reportType: 'lost',
      reporterUid: 'owner_cache',
      reportStatus: 'open',
      itemName: 'HydroFlask bottle',
      canonicalCategory: 'accessories',
      brand: 'HydroFlask',
      model: 'Standard',
      primaryColors: ['blue'],
      materials: ['steel'],
      shapeAndSize: 'cylinder',
      physicalCondition: 'good',
      visibleFeatures: ['mountain sticker'],
      extractedSummary: 'Blue HydroFlask bottle with mountain sticker.',
      zeroPhotoMode: true,
      hasPhoto: false,
      campusZone: 'Library',
      venueLabel: 'Main Library',
      occurredAt: '2026-12-09T09:00:00.000Z',
      createdAt: '2026-12-09T09:05:00.000Z',
      updatedAt: '2026-12-09T09:05:00.000Z',
    };
    const foundProfile: MatchingProfileRecord = {
      ...lostProfile,
      id: 'prof_cache_found',
      reportId: 'rep_cache_found',
      reportType: 'found',
      reporterUid: 'finder_cache',
      occurredAt: '2026-12-09T10:00:00.000Z',
      createdAt: '2026-12-09T10:05:00.000Z',
      updatedAt: '2026-12-09T10:05:00.000Z',
    };
    const report: Report = {
      id: lostProfile.reportId,
      type: 'lost',
      reporterUid: lostProfile.reporterUid,
      status: 'open',
      title: 'HydroFlask bottle',
      description: 'Blue HydroFlask bottle with mountain sticker near library.',
      categoryHint: 'accessories',
      location: {
        campusZone: 'Library',
        venueLabel: 'Main Library',
        cityOrArea: 'North Campus',
      },
      occurredAt: lostProfile.occurredAt,
      privateMediaIds: [],
      zeroPhotoReport: true,
      hasConfidentialEvidence: false,
      createdAt: lostProfile.createdAt,
      updatedAt: lostProfile.updatedAt,
    };

    const agent = new InvestigationAgent(persistence, {
      isConfigured: () => true,
      investigateCandidateMatch: async () => {
        geminiInvestigateCalls += 1;
        return {
          visualScore: 90,
          semanticScore: 92,
          spatialScore: 88,
          temporalScore: 92,
          distinctiveScore: 90,
          overallScore: 91,
          coverageScore: 90,
          confidenceLevel: 'strong_match',
          supportingSignals: ['Matching brand HydroFlask'],
          contradictions: [],
          missingEvidenceNotes: [],
          alternativeExplanations: 'Unlikely coincidence.',
          explainableSummary: 'Strong match on brand and sticker.',
        };
      },
    } as unknown as GeminiInvestigationService);

    const det = deterministicScorePair(lostProfile, foundProfile);

    // Run 1: fresh evaluation invokes Gemini once
    const pass1 = await agent.evaluateShortlistedCandidates({
      jobId: 'job_cache_1',
      report,
      profile: lostProfile,
      ownImages: [],
      shortlisted: [{ candidate: foundProfile, deterministic: det }],
      idToken: 'tok',
    });
    assert.equal(geminiInvestigateCalls, 1);
    assert.equal(pass1.evaluated[0].usedGemini, true);

    // Run 2: unchanged timestamps short-circuit without calling Gemini again
    const pass2 = await agent.evaluateShortlistedCandidates({
      jobId: 'job_cache_2',
      report,
      profile: lostProfile,
      ownImages: [],
      shortlisted: [{ candidate: foundProfile, deterministic: det }],
      idToken: 'tok',
    });
    assert.equal(geminiInvestigateCalls, 1, 'Expected unchanged pair to reuse cached evaluation');
    assert.equal(pass2.evaluated[0].usedGemini, false);

    // Verify reuse_cached_pair_evaluation audit log was recorded
    const storedEvents = Array.from(dbStub.docs.entries())
      .filter(([key]) => key.startsWith('agentEvents/'))
      .map(([, doc]) => doc);
    assert.ok(
      storedEvents.some(
        (e) => e.reportId === report.id && e.action === 'reuse_cached_pair_evaluation',
      ),
    );

    // Run 3: bumping updatedAt (e.g., clarification edit) triggers fresh evaluation
    const updatedLostProfile: MatchingProfileRecord = {
      ...lostProfile,
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const pass3 = await agent.evaluateShortlistedCandidates({
      jobId: 'job_cache_3',
      report: { ...report, updatedAt: updatedLostProfile.updatedAt },
      profile: updatedLostProfile,
      ownImages: [],
      shortlisted: [{ candidate: foundProfile, deterministic: det }],
      idToken: 'tok',
    });
    assert.equal(geminiInvestigateCalls, 2);
    assert.equal(pass3.evaluated[0].usedGemini, true);
  });

  it('exposes clean Gemini telemetry counters with zero secret exposure', () => {
    const snap = getGeminiTelemetrySnapshot();
    assert.equal(typeof snap.totalCalls, 'number');
    assert.equal(typeof snap.totalTokens, 'number');
    assert.equal(typeof snap.timeoutCalls, 'number');
    assert.equal(Object.keys(snap).some((k) => /key|secret|token_raw/i.test(k)), false);
  });

  it(
    'Live Gemini API smoke check when GEMINI_API_KEY is configured',
    { skip: !new LiveGeminiInvestigationService().isConfigured() },
    async () => {
      const liveGemini = new LiveGeminiInvestigationService();
      const extracted = await liveGemini.extractReportSemanticProfile({
        type: 'lost',
        title: 'Black Sony earbuds',
        description: 'Lost matte black Sony LinkBuds charging case near library.',
        categoryHint: 'electronics',
      });
      assert.equal(extracted.canonicalCategory, 'electronics');
      assert.ok(getGeminiTelemetrySnapshot().succeededCalls >= 1);
    },
  );
});
