import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { generateKeyPair, jwtVerify, SignJWT } from 'jose';
import type { TokenVerifier } from '../src/server/auth/firebaseTokenVerifier.ts';
import { errorHandlerMiddleware } from '../src/server/middleware/errorHandler.ts';
import { requestContextMiddleware } from '../src/server/middleware/requestContext.ts';
import {
  FirestorePersistenceService,
  type StoredReportDocument,
} from '../src/server/repositories/firestorePersistence.ts';
import type {
  FirestoreRestClient,
  FirestoreRestWrite,
} from '../src/server/repositories/firestoreRestClient.ts';
import { createApiRouter } from '../src/server/routes/index.ts';

class InMemoryFirestoreRestStub {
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
    const nowIso = new Date().toISOString();
    for (const write of writes) {
      const parts = write.update.name.split('/');
      const docId = parts.pop()!;
      const collection = parts.pop()!;
      const key = `${collection}/${docId}`;

      if (write.currentDocument?.exists === false && this.docs.has(key)) {
        throw new Error(`Document ${key} already exists`);
      }
      if (write.currentDocument?.exists === true && !this.docs.has(key)) {
        throw new Error(`Document ${key} does not exist`);
      }

      const record: Record<string, unknown> = {};
      for (const [k, fv] of Object.entries(write.update.fields)) {
        if ('stringValue' in fv) record[k] = fv.stringValue;
        else if ('booleanValue' in fv) record[k] = fv.booleanValue;
        else if ('integerValue' in fv) record[k] = Number(fv.integerValue);
        else if ('doubleValue' in fv) record[k] = fv.doubleValue;
        else if ('timestampValue' in fv) record[k] = fv.timestampValue;
        else if ('arrayValue' in fv) {
          record[k] = (fv.arrayValue.values ?? []).map((item) =>
            'stringValue' in item ? item.stringValue : '',
          );
        }
      }

      for (const tr of write.updateTransforms ?? []) {
        if (tr.setToServerValue === 'REQUEST_TIME') {
          record[tr.fieldPath] = nowIso;
        }
      }

      this.docs.set(key, record);
    }
  }

  public async runQuery<T>(
    collection: string,
    _idToken: string,
    options: {
      where?: {
        fieldFilter: {
          field: { fieldPath: string };
          value: { stringValue?: string };
        };
      };
      compositeFilters?: {
        fieldFilter: {
          field: { fieldPath: string };
          value: { stringValue?: string };
        };
      }[];
    } = {},
  ): Promise<T[]> {
    const results: T[] = [];
    for (const [key, doc] of this.docs.entries()) {
      if (!key.startsWith(`${collection}/`)) continue;
      if (options.where) {
        const field = options.where.fieldFilter.field.fieldPath;
        const val = options.where.fieldFilter.value.stringValue;
        if (doc[field] !== val) continue;
      }
      if (options.compositeFilters) {
        const matched = options.compositeFilters.every((f) => {
          const field = f.fieldFilter.field.fieldPath;
          const val = f.fieldFilter.value.stringValue;
          return doc[field] === val;
        });
        if (!matched) continue;
      }
      results.push(structuredClone(doc) as T);
    }
    return results;
  }
}

// Valid 1x1 PNG binary (67 bytes > 12-byte magic header check)
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Reports CRUD & Private Media API', () => {
  let server: http.Server;
  let baseUrl: string;
  let privateKey: CryptoKey;
  let publicKey: CryptoKey;
  let store: InMemoryFirestoreRestStub;

  async function issueJwt(sub: string, email: string): Promise<string> {
    return new SignJWT({
      email,
      email_verified: true,
      name: 'Campus Member',
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(sub)
      .setAudience('test-proj')
      .setIssuer('https://securetoken.google.com/test-proj')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);
  }

  before(async () => {
    const kp = await generateKeyPair('RS256');
    privateKey = kp.privateKey;
    publicKey = kp.publicKey;
    store = new InMemoryFirestoreRestStub();

    const persistence = new FirestorePersistenceService(
      store as unknown as FirestoreRestClient,
    );

    const verifyToken: TokenVerifier = async (token: string) => {
      const { payload } = await jwtVerify(token, publicKey, {
        audience: 'test-proj',
        issuer: 'https://securetoken.google.com/test-proj',
      });
      return {
        uid: String(payload.sub),
        email: typeof payload.email === 'string' ? payload.email : undefined,
        emailVerified: payload.email_verified === true,
        displayName: typeof payload.name === 'string' ? payload.name : undefined,
      };
    };

    const app = express();
    app.use(requestContextMiddleware);
    app.use(express.json({ limit: '2mb' }));
    app.use(
      '/api/v1',
      createApiRouter({
        verifyToken,
        persistence,
        bootstrappedAdminEmail: 'admin@reclaim.test',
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
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('rejects spoofed non-image upload and isolates valid private photo to owner/admin', async () => {
    const ownerToken = await issueJwt('uid_finder_1', 'finder1@campus.edu');
    const otherToken = await issueJwt('uid_stranger_2', 'stranger2@campus.edu');
    const adminToken = await issueJwt('uid_admin_9', 'admin@reclaim.test');

    // Forged text payload claiming to be PNG
    const forgedBase64 = Buffer.from('not really a png file payload').toString('base64');
    const badRes = await fetch(`${baseUrl}/api/v1/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'fake.png',
        mimeType: 'image/png',
        base64Data: forgedBase64,
        isSensitiveDocument: false,
      }),
    });
    assert.equal(badRes.status, 400);

    // Valid PNG upload
    const okRes = await fetch(`${baseUrl}/api/v1/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'wallet.png',
        mimeType: 'image/png',
        base64Data: VALID_PNG_BASE64,
        isSensitiveDocument: false,
      }),
    });
    assert.equal(okRes.status, 201);
    const uploaded = (await okRes.json()) as {
      ok: true;
      data: { mediaId: string; mimeType: string; byteSize: number };
    };
    assert.ok(uploaded.data.mediaId.startsWith('med_'));
    assert.equal(uploaded.data.mimeType, 'image/png');

    // Owner retrieves binary image with no-store header
    const ownerGet = await fetch(
      `${baseUrl}/api/v1/media/${uploaded.data.mediaId}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    assert.equal(ownerGet.status, 200);
    assert.equal(ownerGet.headers.get('cache-control'), 'private, no-store');

    // Another user is denied media retrieval
    const otherGet = await fetch(
      `${baseUrl}/api/v1/media/${uploaded.data.mediaId}`,
      { headers: { Authorization: `Bearer ${otherToken}` } },
    );
    assert.equal(otherGet.status, 403);

    // Another user cannot attach finder's mediaId to their report
    const hijackRes = await fetch(`${baseUrl}/api/v1/reports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${otherToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Leather wallet',
        description: 'Brown bifold leather wallet lost near Library steps.',
        categoryHint: 'accessories',
        occurredAt: '2026-12-09T10:00:00Z',
        location: {
          campusZone: 'Library',
          venueLabel: 'Library — Main steps',
          cityOrArea: 'Campus',
        },
        privateMediaIds: [uploaded.data.mediaId],
        confidentialClues: [],
      }),
    });
    assert.equal(hijackRes.status, 403);

    // Admin can inspect private photo
    const adminGet = await fetch(
      `${baseUrl}/api/v1/media/${uploaded.data.mediaId}`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(adminGet.status, 200);
  });

  it('supports zero-photo creation, owner editing, cross-user protection, and closing reports', async () => {
    const ownerToken = await issueJwt('uid_student_a', 'student.a@campus.edu');
    const otherToken = await issueJwt('uid_student_b', 'student.b@campus.edu');

    const createRes = await fetch(`${baseUrl}/api/v1/reports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Silver water bottle',
        description: 'Insulated silver bottle with a matte black cap.',
        categoryHint: 'other',
        occurredAt: '2026-12-09T11:30:00Z',
        location: {
          campusZone: 'Cafeteria',
          venueLabel: 'Cafeteria — Window table',
          cityOrArea: 'Campus',
        },
        privateMediaIds: [],
        confidentialClues: [],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      data: { report: StoredReportDocument; investigationStatus?: string };
    };
    assert.equal(created.data.report.zeroPhotoReport, true);
    assert.equal(created.data.investigationStatus, 'no_match_yet');

    const reportId = created.data.report.id;

    // Non-owner cannot edit or close
    const otherPatch = await fetch(`${baseUrl}/api/v1/reports/${reportId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${otherToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Tampered title',
        description: 'Attempted unauthorized modification of someone else report.',
        categoryHint: 'other',
        occurredAt: '2026-12-09T11:30:00Z',
        location: {
          campusZone: 'Library',
          venueLabel: 'Library',
          cityOrArea: 'Campus',
        },
      }),
    });
    assert.equal(otherPatch.status, 403);

    const otherClose = await fetch(`${baseUrl}/api/v1/reports/${reportId}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(otherClose.status, 403);

    // Owner updates report details
    const ownerPatch = await fetch(`${baseUrl}/api/v1/reports/${reportId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Silver Hydro Flask bottle',
        description: 'Insulated silver bottle with a matte black cap and slight dent.',
        categoryHint: 'other',
        occurredAt: '2026-12-09T12:00:00Z',
        location: {
          campusZone: 'Library',
          venueLabel: 'Library — Reading room',
          cityOrArea: 'Campus',
        },
      }),
    });
    assert.equal(ownerPatch.status, 200);
    const patchedBody = (await ownerPatch.json()) as {
      data: { report: { title: string; location: { campusZone?: string } } };
    };
    assert.equal(patchedBody.data.report.title, 'Silver Hydro Flask bottle');
    assert.equal(patchedBody.data.report.location.campusZone, 'Library');

    // Owner closes report
    const closeRes = await fetch(`${baseUrl}/api/v1/reports/${reportId}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(closeRes.status, 200);
    const closedBody = (await closeRes.json()) as {
      data: { report: { status: string } };
    };
    assert.equal(closedBody.data.report.status, 'closed');

    // Editing a closed report is blocked (409)
    const editAfterClose = await fetch(`${baseUrl}/api/v1/reports/${reportId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Reopen attempt',
        description: 'Trying to edit a report after it was already closed.',
        categoryHint: 'other',
        occurredAt: '2026-12-09T12:00:00Z',
        location: {
          campusZone: 'Library',
          venueLabel: 'Library',
          cityOrArea: 'Campus',
        },
      }),
    });
    assert.equal(editAfterClose.status, 409);
  });
});
