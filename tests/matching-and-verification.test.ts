import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { generateKeyPair, jwtVerify, SignJWT } from 'jose';
import type { TokenVerifier } from '../src/server/auth/firebaseTokenVerifier.ts';
import { errorHandlerMiddleware } from '../src/server/middleware/errorHandler.ts';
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
  GeminiUnavailableError,
  type GeminiImageInput,
  type GeminiInvestigationService,
} from '../src/server/services/geminiService.ts';
import { stripImageMetadataServerSide } from '../src/server/services/imageSanitizer.ts';
import { AutonomousInvestigationPipeline } from '../src/server/services/investigationPipeline.ts';
import {
  sealVerificationPayload,
  unsealVerificationPayload,
} from '../src/server/services/sealedVerification.ts';
import type {
  MatchingProfileRecord,
  VerificationAnswerSubmission,
  VerificationQuestion,
} from '../src/shared/types/domain.ts';

class RichInMemoryFirestoreStub {
  public readonly docs = new Map<string, Record<string, unknown>>();

  public documentPath(collection: string, docId: string): string {
    return `projects/test-proj/databases/test-db/documents/${collection}/${docId}`;
  }

  public async getDocument<T>(
    collection: string,
    docId: string,
  ): Promise<T | null> {
    const found = this.docs.get(`${collection}/${docId}`);
    return found ? (structuredClone(found) as T) : null;
  }

  public async commitWrites(writes: FirestoreRestWrite[]): Promise<void> {
    // Pre-validate batch preconditions atomically
    for (const write of writes) {
      const parts = write.update.name.split('/');
      const docId = parts.pop()!;
      const collection = parts.pop()!;
      const key = `${collection}/${docId}`;
      if (write.currentDocument?.exists === false && this.docs.has(key)) {
        throw new Error(`ALREADY_EXISTS: Document ${key} already exists`);
      }
      if (write.currentDocument?.exists === true && !this.docs.has(key)) {
        throw new Error(`NOT_FOUND: Document ${key} does not exist`);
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

  private matchesFilter(
    doc: Record<string, unknown>,
    filter: FirestoreFilter,
  ): boolean {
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

class ControllableGeminiStub implements GeminiInvestigationService {
  public failAll = false;

  public isConfigured(): boolean {
    return true;
  }

  public async analyzeItemPhotos(
    _images: GeminiImageInput[],
    hintText?: string,
  ) {
    if (this.failAll) {
      throw new GeminiUnavailableError('Simulated upstream outage', true);
    }
    const hint = (hintText ?? '').toLowerCase();
    if (hint.includes('casio') || hint.includes('watch')) {
      return {
        itemName: 'Silver Casio digital wristwatch',
        canonicalCategory: 'jewelry_watches' as const,
        brand: 'Casio',
        model: 'A158W',
        primaryColors: ['silver', 'black'],
        secondaryColors: [],
        materials: ['stainless steel'],
        shapeAndSize: 'rectangular digital watch',
        physicalCondition: 'lightly worn',
        distinctiveMarks: ['small scratch on clasp'],
        structuredDescription:
          'Silver stainless steel Casio digital watch with black face and small scratch on clasp.',
        unknownAttributes: ['serialNumber'],
      };
    }
    return {
      itemName: 'Matte black wireless earbuds',
      canonicalCategory: 'electronics' as const,
      brand: 'Sony',
      model: 'WF-1000XM5',
      primaryColors: ['black'],
      secondaryColors: ['grey'],
      materials: ['plastic'],
      shapeAndSize: 'pocket charging case',
      physicalCondition: 'good',
      distinctiveMarks: ['blue NASA sticker inside lid'],
      structuredDescription:
        'Matte black wireless earbuds in charging case with dark grey pouch.',
      unknownAttributes: [],
    };
  }

  public async extractReportSemanticProfile(input: {
    type: 'lost' | 'found';
    title: string;
    description: string;
    categoryHint: MatchingProfileRecord['canonicalCategory'];
  }) {
    if (this.failAll) {
      throw new GeminiUnavailableError('Simulated outage', true);
    }
    const text = `${input.title} ${input.description}`.toLowerCase();
    const colors: string[] = [];
    for (const c of ['silver', 'black', 'brown', 'blue', 'white']) {
      if (text.includes(c)) colors.push(c);
    }
    const marks: string[] = [];
    if (text.includes('brown leather')) marks.push('brown leather strap');
    if (text.includes('black strap')) marks.push('black strap');
    if (text.includes('scratch')) marks.push('scratch on clasp');

    return {
      itemName: input.title,
      canonicalCategory: input.categoryHint,
      brand: text.includes('casio')
        ? 'Casio'
        : text.includes('sony')
          ? 'Sony'
          : 'unknown',
      model: 'unknown',
      primaryColors: colors.length > 0 ? colors : ['black'],
      secondaryColors: [],
      materials: text.includes('leather') ? ['leather'] : ['metal'],
      shapeAndSize: 'standard',
      physicalCondition: 'good',
      distinctiveMarks: marks,
      structuredDescription: `${input.title}. ${input.description}`.slice(0, 1000),
      unknownAttributes: ['serialNumber'],
    };
  }

  public async investigateCandidateMatch(
    lostProfile: MatchingProfileRecord,
    foundProfile: MatchingProfileRecord,
  ) {
    if (this.failAll) {
      throw new GeminiUnavailableError('Simulated outage', true);
    }
    const lostText = `${lostProfile.itemName} ${lostProfile.extractedSummary} ${lostProfile.visibleFeatures.join(' ')}`.toLowerCase();
    const foundText = `${foundProfile.itemName} ${foundProfile.extractedSummary} ${foundProfile.visibleFeatures.join(' ')}`.toLowerCase();

    const contradictions = [];
    if (
      (lostText.includes('black strap') && foundText.includes('brown leather strap')) ||
      (lostText.includes('brown leather strap') && foundText.includes('black strap'))
    ) {
      contradictions.push({
        dimension: 'distinctive' as const,
        severity: 'major' as const,
        summary: 'Watch strap material/color conflict: black strap vs brown leather strap',
        lostEvidence: 'black strap',
        foundEvidence: 'brown leather strap',
      });
    }

    const bothAudio =
      (lostText.includes('earphone') || lostText.includes('earbud')) &&
      (foundText.includes('earphone') || foundText.includes('earbud'));
    const bothCasio = lostText.includes('casio') && foundText.includes('casio');

    const baseSemantic = bothAudio || bothCasio ? 91 : 72;
    const penalty = contradictions.length * 25;
    const overall = Math.max(35, baseSemantic - penalty);

    return {
      visualScore: contradictions.length > 0 ? 42 : 84,
      semanticScore: baseSemantic,
      spatialScore: lostProfile.campusZone === foundProfile.campusZone ? 88 : 55,
      temporalScore: 86,
      distinctiveScore: contradictions.length > 0 ? 30 : 80,
      overallScore: overall,
      coverageScore: lostProfile.hasPhoto && foundProfile.hasPhoto ? 92 : 70,
      confidenceLevel:
        overall >= 76 && contradictions.length === 0
          ? ('strong_match' as const)
          : ('possible_match' as const),
      supportingSignals: [
        bothAudio
          ? 'Both refer to wireless earphones/earbuds'
          : 'Item type and brand match',
        `Same campus zone (${foundProfile.campusZone})`,
      ],
      contradictions,
      missingEvidenceNotes: lostProfile.zeroPhotoMode
        ? ['Lost report submitted without a photo; matched from description and traits.']
        : [],
      alternativeExplanations: '',
      explainableSummary:
        contradictions.length > 0
          ? 'Brand matches, but strap details conflict and need manual review.'
          : 'Strong item, location, and timeframe alignment between the lost and found reports.',
    };
  }

  public async generateVerificationChallenge() {
    return {
      questions: [
        {
          questionId: 'q_1',
          prompt: 'What sticker or marking is located inside the lid or back?',
          targetAspect: 'inner lid marking',
        },
      ],
      expectedSummary: 'Blue NASA sticker inside the lid',
    };
  }

  public async evaluateVerificationAnswers(input: {
    questions: VerificationQuestion[];
    expectedSummary: string;
    claimantAnswers: VerificationAnswerSubmission[];
  }) {
    const ans = input.claimantAnswers.map((a) => a.answer.toLowerCase()).join(' ');
    if (ans.includes('nasa') || ans.includes('blue')) {
      return {
        outcome: 'passed' as const,
        confidenceScore: 93,
        rationale: 'Answer accurately identifies the private detail on the item.',
        contradictionDetected: false,
        missingInformation: [],
      };
    }
    return {
      outcome: 'failed' as const,
      confidenceScore: 15,
      rationale: 'Submitted answer does not match the recorded private detail.',
      contradictionDetected: true,
      missingInformation: [],
    };
  }
}

const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('End-to-End Matching, Verification & Locking Scenarios (A-I)', () => {
  let server: http.Server;
  let baseUrl: string;
  let privateKey: CryptoKey;
  let stub: RichInMemoryFirestoreStub;
  let gemini: ControllableGeminiStub;
  let pipeline: AutonomousInvestigationPipeline;
  let persistence: FirestorePersistenceService;

  const signToken = async (uid: string, email: string) =>
    new SignJWT({ email, email_verified: true })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(uid)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey);

  before(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const publicKey = pair.publicKey;
    const verifier: TokenVerifier = async (token) => {
      const res = await jwtVerify(token, publicKey);
      return {
        uid: String(res.payload.sub),
        email: typeof res.payload.email === 'string' ? res.payload.email : undefined,
        emailVerified: Boolean(res.payload.email_verified),
        displayName: 'Test Student',
      };
    };

    stub = new RichInMemoryFirestoreStub();
    persistence = new FirestorePersistenceService(
      stub as unknown as FirestoreRestClient,
    );
    gemini = new ControllableGeminiStub();
    pipeline = new AutonomousInvestigationPipeline(persistence, gemini);

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json({ limit: '8mb' }));
    app.use(
      '/api/v1',
      createApiRouter({
        verifyToken: verifier,
        persistence,
        geminiService: gemini,
        pipeline,
      }),
    );
    app.use(errorHandlerMiddleware);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  async function runLatestReportInvestigation(uid: string, email: string, reportId: string) {
    const token = await signToken(uid, email);
    const actor = {
      uid,
      email,
      emailVerified: true,
      role: 'member' as const,
      isBootstrappedAdmin: false,
    };
    const report = await persistence.getReportById(reportId, token, actor);
    assert.ok(report, `Expected report ${reportId}`);
    return pipeline.runInvestigationForReport(report, actor, token);
  }

  it('Scenario A & G: zero-photo lost Casio watch filed earlier auto-matches later found Casio watch with photo', async () => {
    const ownerToken = await signToken('owner_a', 'ownera@example.edu');
    const finderToken = await signToken('finder_a', 'findera@example.edu');

    // Day 1: Lost report submitted WITHOUT photo
    const lostRes = await fetch(`${baseUrl}/reports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Silver Casio digital watch',
        description:
          'Lost my silver Casio stainless steel wristwatch near Library reading table.',
        categoryHint: 'jewelry_watches',
        occurredAt: '2026-12-01T10:00:00.000Z',
        location: { campusZone: 'Library', venueLabel: 'Library Floor 2', cityOrArea: 'Campus' },
        structuredAttributes: { brand: 'Casio', primaryColors: ['silver'] },
        privateMediaIds: [],
        confidentialClues: [],
      }),
    });
    assert.equal(lostRes.status, 201);
    const lostJson = (await lostRes.json()) as { data: { report: { id: string } } };
    await runLatestReportInvestigation('owner_a', 'ownera@example.edu', lostJson.data.report.id);

    // Day 4: Finder uploads photo + reports found Casio watch
    const medRes = await fetch(`${baseUrl}/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${finderToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mimeType: 'image/png',
        fileName: 'casio.png',
        base64Data: VALID_PNG_BASE64,
        isSensitiveDocument: false,
      }),
    });
    const medJson = (await medRes.json()) as { data: { mediaId: string } };

    const aiRes = await fetch(`${baseUrl}/ai/analyze-media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${finderToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mediaIds: [medJson.data.mediaId],
        hintText: 'Casio watch',
      }),
    });
    assert.equal(aiRes.status, 200);
    const aiJson = (await aiRes.json()) as { data: { analysis: { brand: string } } };
    assert.equal(aiJson.data.analysis.brand, 'Casio');

    const foundRes = await fetch(`${baseUrl}/reports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${finderToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'found',
        title: 'Silver Casio digital wristwatch',
        description: 'Found silver Casio watch on study table in Library Floor 2.',
        categoryHint: 'jewelry_watches',
        occurredAt: '2026-12-04T14:00:00.000Z',
        location: { campusZone: 'Library', venueLabel: 'Library Floor 2', cityOrArea: 'Campus' },
        storageLocation: 'Library Front Desk',
        privateMediaIds: [medJson.data.mediaId],
        confidentialClues: [
          { promptHint: 'Clasp marking', secretDetail: 'Blue NASA sticker inside the lid' },
        ],
      }),
    });
    assert.equal(foundRes.status, 201);
    const foundJson = (await foundRes.json()) as { data: { report: { id: string } } };
    const job = await runLatestReportInvestigation(
      'finder_a',
      'findera@example.edu',
      foundJson.data.report.id,
    );
    assert.equal(job.status, 'match_identified');

    const ownerMatchesRes = await fetch(`${baseUrl}/matches`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const ownerMatches = (await ownerMatchesRes.json()) as {
      data: { matches: Array<{ lostReportId: string; foundReportId: string; scores: { overall: number } }> };
    };
    const casioMatch = ownerMatches.data.matches.find(
      (m) => m.lostReportId === lostJson.data.report.id && m.foundReportId === foundJson.data.report.id,
    );
    assert.ok(casioMatch, 'Zero-photo lost Casio should match found Casio with photo');
    assert.ok(casioMatch.scores.overall >= 70);
  });

  it('Scenario B, C, D & E: matches synonyms (earphones/earbuds), photo-lost+text-found, and flags contradictions', async () => {
    const u1 = await signToken('owner_c', 'ownerc@example.edu');
    const u2 = await signToken('finder_c', 'finderc@example.edu');

    // Photo lost "earphones" vs text-only found "earbuds" (Scenarios B/C/D)
    const lostMedia = await (
      await fetch(`${baseUrl}/media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${u1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: 'image/png',
          fileName: 'earphones.png',
          base64Data: VALID_PNG_BASE64,
        }),
      })
    ).json() as { data: { mediaId: string } };

    const lostEarphones = await (
      await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${u1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'lost',
          title: 'Black wireless earphones',
          description: 'Lost my black wireless earphones in Cafeteria.',
          categoryHint: 'electronics',
          occurredAt: '2026-12-08T11:00:00.000Z',
          location: { campusZone: 'Cafeteria', venueLabel: 'Cafeteria', cityOrArea: 'Campus' },
          privateMediaIds: [lostMedia.data.mediaId],
        }),
      })
    ).json() as { data: { report: { id: string } } };
    await runLatestReportInvestigation('owner_c', 'ownerc@example.edu', lostEarphones.data.report.id);

    const foundEarbuds = await (
      await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${u2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'found',
          title: 'Bluetooth earbuds in black case',
          description: 'Found black wireless Bluetooth earbuds near Cafeteria counter.',
          categoryHint: 'electronics',
          occurredAt: '2026-12-08T12:30:00.000Z',
          location: { campusZone: 'Cafeteria', venueLabel: 'Cafeteria', cityOrArea: 'Campus' },
          storageLocation: 'Security Office',
          privateMediaIds: [],
        }),
      })
    ).json() as { data: { report: { id: string } } };
    await runLatestReportInvestigation('finder_c', 'finderc@example.edu', foundEarbuds.data.report.id);

    const matchesRes = await (
      await fetch(`${baseUrl}/matches`, {
        headers: { Authorization: `Bearer ${u1}` },
      })
    ).json() as {
      data: { matches: Array<{ lostReportId: string; foundReportId: string; contradictions: unknown[] }> };
    };
    assert.ok(
      matchesRes.data.matches.some(
        (m) =>
          m.lostReportId === lostEarphones.data.report.id &&
          m.foundReportId === foundEarbuds.data.report.id,
      ),
      'Earphones (photo) and earbuds (text) should match semantically',
    );

    // Scenario E: Conflicting strap details flagged
    const lostBlackStrap = await (
      await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${u1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'lost',
          title: 'Casio wristwatch with black strap',
          description: 'Lost my Casio analog watch with a black strap in Hostel lobby.',
          categoryHint: 'jewelry_watches',
          occurredAt: '2026-12-08T08:00:00.000Z',
          location: { campusZone: 'Hostel', venueLabel: 'Hostel Lobby', cityOrArea: 'Campus' },
        }),
      })
    ).json() as { data: { report: { id: string } } };
    await runLatestReportInvestigation('owner_c', 'ownerc@example.edu', lostBlackStrap.data.report.id);

    const foundBrownStrap = await (
      await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${u2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'found',
          title: 'Casio watch with brown leather strap',
          description: 'Found a Casio watch with a brown leather strap in Hostel lobby.',
          categoryHint: 'jewelry_watches',
          occurredAt: '2026-12-08T09:00:00.000Z',
          location: { campusZone: 'Hostel', venueLabel: 'Hostel Lobby', cityOrArea: 'Campus' },
          storageLocation: 'Security Office',
        }),
      })
    ).json() as { data: { report: { id: string } } };
    await runLatestReportInvestigation('finder_c', 'finderc@example.edu', foundBrownStrap.data.report.id);

    const conflictMatches = await (
      await fetch(`${baseUrl}/matches`, {
        headers: { Authorization: `Bearer ${u1}` },
      })
    ).json() as {
      data: {
        matches: Array<{
          lostReportId: string;
          foundReportId: string;
          status: string;
          contradictions: Array<{ summary: string }>;
        }>;
      };
    };
    const flagged = conflictMatches.data.matches.find(
      (m) =>
        m.lostReportId === lostBlackStrap.data.report.id &&
        m.foundReportId === foundBrownStrap.data.report.id,
    );
    assert.ok(flagged, 'Conflicting watch candidate should be evaluated');
    assert.ok(flagged.contradictions.length > 0, 'Contradiction must be flagged');
    assert.equal(flagged.status, 'contradiction_flagged');
  });

  it('Scenario F & I: enforces non-leaking questions, locks after 3 wrong verification attempts, and atomically prevents duplicate claims', async () => {
    const owner1 = await signToken('owner_f1', 'ownerf1@example.edu');
    const owner2 = await signToken('owner_f2', 'ownerf2@example.edu');
    const finder = await signToken('finder_f', 'finderf@example.edu');

    const found = await (
      await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${finder}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'found',
          title: 'Sony wireless earbuds case',
          description: 'Found matte black Sony earbuds case near Auditorium seats.',
          categoryHint: 'electronics',
          occurredAt: '2026-12-09T10:00:00.000Z',
          location: { campusZone: 'Auditorium', venueLabel: 'Auditorium', cityOrArea: 'Campus' },
          storageLocation: 'Security Office',
          confidentialClues: [
            { promptHint: 'Inside lid', secretDetail: 'Blue NASA sticker inside the lid' },
          ],
        }),
      })
    ).json() as { data: { report: { id: string } } };
    await runLatestReportInvestigation('finder_f', 'finderf@example.edu', found.data.report.id);

    const lostWrong = await (
      await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'lost',
          title: 'Sony wireless earbuds',
          description: 'Lost my matte black Sony wireless earbuds in Auditorium.',
          categoryHint: 'electronics',
          occurredAt: '2026-12-09T09:00:00.000Z',
          location: { campusZone: 'Auditorium', venueLabel: 'Auditorium', cityOrArea: 'Campus' },
        }),
      })
    ).json() as { data: { report: { id: string } } };
    await runLatestReportInvestigation('owner_f1', 'ownerf1@example.edu', lostWrong.data.report.id);

    const lostReal = await (
      await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'lost',
          title: 'Sony wireless earbuds in black case',
          description: 'Lost matte black Sony wireless earbuds at Auditorium front row.',
          categoryHint: 'electronics',
          occurredAt: '2026-12-09T09:15:00.000Z',
          location: { campusZone: 'Auditorium', venueLabel: 'Auditorium', cityOrArea: 'Campus' },
        }),
      })
    ).json() as { data: { report: { id: string } } };
    await runLatestReportInvestigation('owner_f2', 'ownerf2@example.edu', lostReal.data.report.id);

    const m1List = (
      await (await fetch(`${baseUrl}/matches`, { headers: { Authorization: `Bearer ${owner1}` } })).json()
    ) as { data: { matches: Array<{ id: string; foundReportId: string }> } };
    const match1 = m1List.data.matches.find((m) => m.foundReportId === found.data.report.id)!;

    // Start verification for owner1
    const claim1Res = await fetch(`${baseUrl}/matches/${match1.id}/claims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner1}` },
    });
    assert.equal(claim1Res.status, 201);
    const claim1Json = (await claim1Res.json()) as {
      data: { claim: { id: string; questions: VerificationQuestion[] } };
    };
    const qText = claim1Json.data.claim.questions.map((q) => q.prompt).join(' ');
    assert.ok(!qText.toLowerCase().includes('nasa'), 'Question must never leak the secret answer!');

    // Wrong answers x3 -> locks on 3rd attempt (cooldown applies after 2nd failure)
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (attempt === 3) {
        const storedClaim = stub.docs.get(`claims/${claim1Json.data.claim.id}`);
        if (storedClaim) {
          stub.docs.set(`claims/${claim1Json.data.claim.id}`, {
            ...storedClaim,
            cooldownUntil: new Date(Date.now() - 1000).toISOString(),
          });
        }
      }
      const subRes = await fetch(`${baseUrl}/claims/${claim1Json.data.claim.id}/submit`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answers: [{ questionId: claim1Json.data.claim.questions[0].questionId, answer: 'plain black nothing inside' }],
        }),
      });
      assert.equal(subRes.status, 200);
      const subJson = (await subRes.json()) as { data: { claim: { status: string; attemptCount: number } } };
      assert.equal(subJson.data.claim.attemptCount, attempt);
      assert.equal(subJson.data.claim.status, attempt === 3 ? 'locked' : 'failed');
    }

    // 4th attempt is blocked with 423
    const lockedRes = await fetch(`${baseUrl}/claims/${claim1Json.data.claim.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        answers: [{ questionId: claim1Json.data.claim.questions[0].questionId, answer: 'Blue NASA sticker' }],
      }),
    });
    assert.equal(lockedRes.status, 423);

    // Owner2 verifies correctly and finder approves -> creates atomic /foundClaimsLock
    const m2List = (
      await (await fetch(`${baseUrl}/matches`, { headers: { Authorization: `Bearer ${owner2}` } })).json()
    ) as { data: { matches: Array<{ id: string; foundReportId: string }> } };
    const match2 = m2List.data.matches.find((m) => m.foundReportId === found.data.report.id)!;

    const claim2Json = (
      await (
        await fetch(`${baseUrl}/matches/${match2.id}/claims`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${owner2}` },
        })
      ).json()
    ) as { data: { claim: { id: string; questions: VerificationQuestion[] } } };

    // Claimant cannot self-approve!
    const selfApprove = await fetch(`${baseUrl}/claims/${claim2Json.data.claim.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner2}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(selfApprove.status, 403);

    const passRes = await fetch(`${baseUrl}/claims/${claim2Json.data.claim.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner2}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        answers: [{ questionId: claim2Json.data.claim.questions[0].questionId, answer: 'Blue NASA sticker inside the lid' }],
      }),
    });
    assert.equal(passRes.status, 200);

    const approveRes = await fetch(`${baseUrl}/claims/${claim2Json.data.claim.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${finder}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingLocation: 'Security Office' }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as {
      data: { recovery: { id: string; status: string; recoveryCode?: string } };
    };
    assert.equal(approveJson.data.recovery.status, 'authorized');
    // Finder approval response MUST NOT expose owner's 6-digit recoveryCode
    assert.equal(approveJson.data.recovery.recoveryCode, undefined);

    // Scenario I: Attempting to approve a second claim on the same found item is atomically rejected (409)
    const duplicateApprove = await fetch(
      `${baseUrl}/claims/${claim1Json.data.claim.id}/approve`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await signToken('admin_1', 'gopinaidukoppula542@gmail.com')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(duplicateApprove.status, 409);

    // Owner retrieves their private 6-digit recovery code
    const ownerRecRes = await fetch(`${baseUrl}/recoveries`, {
      headers: { Authorization: `Bearer ${owner2}` },
    });
    assert.equal(ownerRecRes.status, 200);
    const ownerRecJson = (await ownerRecRes.json()) as {
      data: { recoveries: Array<{ id: string; recoveryCode?: string }> };
    };
    const recoveryCode = ownerRecJson.data.recoveries.find(
      (r) => r.id === approveJson.data.recovery.id,
    )?.recoveryCode;
    assert.ok(recoveryCode && /^\d{6}$/.test(recoveryCode));

    // Finder verifies 6-digit code in person -> handover_pending_confirmation
    const verifyRes = await fetch(
      `${baseUrl}/recoveries/${approveJson.data.recovery.id}/verify-code`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${finder}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ recoveryCode }),
      },
    );
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as { data: { recovery: { status: string } } };
    assert.equal(verifyJson.data.recovery.status, 'handover_pending_confirmation');

    // Owner confirms physical receipt -> completed
    const confirmRes = await fetch(
      `${baseUrl}/recoveries/${approveJson.data.recovery.id}/confirm`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    assert.equal(confirmRes.status, 200);
    const confirmJson = (await confirmRes.json()) as { data: { recovery: { status: string } } };
    assert.equal(confirmJson.data.recovery.status, 'completed');
  });

  it('Scenario H: gracefully falls back when Gemini fails without blocking report submission or photo flow', async () => {
    gemini.failAll = true;
    try {
      const token = await signToken('user_h', 'userh@example.edu');
      const medJson = (
        await (
          await fetch(`${baseUrl}/media`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mimeType: 'image/png',
              fileName: 'fallback.png',
              base64Data: VALID_PNG_BASE64,
            }),
          })
        ).json()
      ) as { data: { mediaId: string } };

      const aiRes = await fetch(`${baseUrl}/ai/analyze-media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaIds: [medJson.data.mediaId] }),
      });
      assert.equal(aiRes.status, 200);
      const aiJson = (await aiRes.json()) as {
        data: { analysis: null; fallbackRequired: boolean };
      };
      assert.equal(aiJson.data.analysis, null);
      assert.equal(aiJson.data.fallbackRequired, true);

      const repRes = await fetch(`${baseUrl}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'lost',
          title: 'Blue hydroflask water bottle',
          description: 'Lost dark blue insulated steel water bottle near Sports Ground.',
          categoryHint: 'other',
          occurredAt: '2026-12-09T12:00:00.000Z',
          location: { campusZone: 'Sports Ground', venueLabel: 'Sports Ground', cityOrArea: 'Campus' },
          privateMediaIds: [medJson.data.mediaId],
        }),
      });
      assert.equal(repRes.status, 201);
      const repJson = (await repRes.json()) as { data: { report: { id: string } } };
      const job = await runLatestReportInvestigation('user_h', 'userh@example.edu', repJson.data.report.id);
      assert.ok(job.id);
    } finally {
      gemini.failAll = false;
    }
  });

  it('seals/unseals verification secrets via AES-256-GCM and strips JPEG EXIF APP1 segments server-side', () => {
    const sealed = sealVerificationPayload({
      reportId: 'rep_123456',
      clues: [{ promptHint: 'Case sticker', secretDetail: 'Blue NASA sticker' }],
      expectedSummary: 'Blue NASA sticker',
    });
    assert.ok(!sealed.includes('NASA'));
    const unsealed = unsealVerificationPayload(sealed);
    assert.equal(unsealed.expectedSummary, 'Blue NASA sticker');

    // Synthetic JPEG with SOI + APP1(EXIF payload) + SOS + EOI
    const exifPayload = Buffer.from('Exif\0\0GPS_LAT_SECRET', 'ascii');
    const app1Len = Buffer.alloc(2);
    app1Len.writeUInt16BE(2 + exifPayload.byteLength);
    const syntheticJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]), // SOI
      Buffer.from([0xff, 0xe1]), // APP1
      app1Len,
      exifPayload,
      Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x02, 0xff, 0xd9]), // SOS + scan + EOI
    ]);
    const cleaned = stripImageMetadataServerSide(syntheticJpeg, 'image/jpeg');
    assert.ok(!cleaned.toString('ascii').includes('GPS_LAT_SECRET'));
    assert.equal(cleaned[0], 0xff);
    assert.equal(cleaned[1], 0xd8);
  });
});
