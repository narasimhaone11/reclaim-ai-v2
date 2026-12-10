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
  type StoredPrivateEvidenceDocument,
  type StoredReportDocument,
} from '../src/server/repositories/firestorePersistence.ts';
import type {
  FirestoreRestClient,
  FirestoreRestWrite,
} from '../src/server/repositories/firestoreRestClient.ts';
import { createApiRouter } from '../src/server/routes/index.ts';
import type { NotificationItem, UserProfile } from '../src/shared/types/domain.ts';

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

describe('Authentication, RBAC & Ownership Authorization', () => {
  let server: http.Server;
  let baseUrl: string;
  let privateKey: CryptoKey;
  let publicKey: CryptoKey;
  let store: InMemoryFirestoreRestStub;
  let createdReportId: string;

  async function issueJwt(claims: {
    sub: string;
    email: string;
    email_verified: boolean;
    name?: string;
  }): Promise<string> {
    return new SignJWT({
      email: claims.email,
      email_verified: claims.email_verified,
      name: claims.name ?? 'Test User',
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(claims.sub)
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
    app.use(express.json());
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

  it('rejects unauthenticated requests with 401', async () => {
    const res = await fetch(`${baseUrl}/api/v1/reports`);
    assert.equal(res.status, 401);
  });

  it('rejects forged or invalid JWT tokens with 401', async () => {
    const res = await fetch(`${baseUrl}/api/v1/reports`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(res.status, 401);
  });

  it('rejects unverified email spoofing attempts with 403', async () => {
    const unverifiedAdminToken = await issueJwt({
      sub: 'uid_spoof_admin',
      email: 'admin@reclaim.test',
      email_verified: false,
    });
    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${unverifiedAdminToken}` },
    });
    assert.equal(res.status, 403);
  });

  it('provisions ordinary users with non-privileged member role only', async () => {
    const memberToken = await issueJwt({
      sub: 'uid_owner_a',
      email: 'owner.a@example.com',
      email_verified: true,
      name: 'Owner Alice',
    });

    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: true;
      data: { actor: { role: string }; profile: UserProfile };
    };
    assert.equal(body.data.actor.role, 'member');
    assert.equal(body.data.profile.role, 'member');
  });

  it('blocks ordinary users from admin routes and self-granting admin access', async () => {
    const memberToken = await issueJwt({
      sub: 'uid_owner_a',
      email: 'owner.a@example.com',
      email_verified: true,
    });

    const overviewRes = await fetch(`${baseUrl}/api/v1/admin/overview`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(overviewRes.status, 403);

    const selfGrantRes = await fetch(`${baseUrl}/api/v1/admin/grants`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${memberToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ targetUid: 'uid_owner_a' }),
    });
    assert.equal(selfGrantRes.status, 403);
  });

  it('persists reports and isolates privateEvidence from other users', async () => {
    const ownerToken = await issueJwt({
      sub: 'uid_owner_a',
      email: 'owner.a@example.com',
      email_verified: true,
    });
    const otherUserToken = await issueJwt({
      sub: 'uid_other_b',
      email: 'other.b@example.com',
      email_verified: true,
    });
    const adminToken = await issueJwt({
      sub: 'uid_admin_root',
      email: 'admin@reclaim.test',
      email_verified: true,
    });

    const createRes = await fetch(`${baseUrl}/api/v1/reports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Titanium key organizer with brass fob',
        description:
          'Dropped near the west entrance turnstiles during morning commute.',
        categoryHint: 'keys',
        occurredAt: '2026-12-09T09:15:00Z',
        location: {
          venueLabel: 'West Metro Concourse',
          cityOrArea: 'Downtown',
        },
        privateMediaIds: [],
        confidentialClues: [
          {
            promptHint: 'Engraved initials on brass tag',
            secretDetail: 'Engraved A.K. 2024 on underside',
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as {
      ok: true;
      data: { report: StoredReportDocument; privateEvidenceId: string | null };
    };
    createdReportId = createdBody.data.report.id;
    assert.equal(createdBody.data.report.reporterUid, 'uid_owner_a');
    assert.ok(createdBody.data.privateEvidenceId);

    // Owner can read report and private evidence
    const ownerPrivRes = await fetch(
      `${baseUrl}/api/v1/reports/${createdReportId}/private-evidence`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    assert.equal(ownerPrivRes.status, 200);
    const ownerPrivBody = (await ownerPrivRes.json()) as {
      ok: true;
      data: { evidence: StoredPrivateEvidenceDocument[] };
    };
    assert.equal(
      ownerPrivBody.data.evidence[0]?.clueSecrets[0],
      'Engraved A.K. 2024 on underside',
    );

    // Other user is denied access to both the report and its privateEvidence
    const otherReportRes = await fetch(
      `${baseUrl}/api/v1/reports/${createdReportId}`,
      { headers: { Authorization: `Bearer ${otherUserToken}` } },
    );
    assert.equal(otherReportRes.status, 403);

    const otherPrivRes = await fetch(
      `${baseUrl}/api/v1/reports/${createdReportId}/private-evidence`,
      { headers: { Authorization: `Bearer ${otherUserToken}` } },
    );
    assert.equal(otherPrivRes.status, 403);

    // Verified admin can inspect overview and private evidence
    const adminOverviewRes = await fetch(`${baseUrl}/api/v1/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminOverviewRes.status, 200);
  });

  it('prevents cross-user notification tampering', async () => {
    store.docs.set('notifications/notif_user_a', {
      id: 'notif_user_a',
      recipientUid: 'uid_owner_a',
      kind: 'match_found',
      title: 'Match detected',
      message: 'Potential match found.',
      read: false,
      createdAt: new Date().toISOString(),
    } satisfies NotificationItem);

    const otherUserToken = await issueJwt({
      sub: 'uid_other_b',
      email: 'other.b@example.com',
      email_verified: true,
    });

    const listOther = await fetch(`${baseUrl}/api/v1/notifications`, {
      headers: { Authorization: `Bearer ${otherUserToken}` },
    });
    assert.equal(listOther.status, 200);
    const listBody = (await listOther.json()) as {
      data: { notifications: NotificationItem[] };
    };
    assert.equal(listBody.data.notifications.length, 0);

    const tamperRes = await fetch(
      `${baseUrl}/api/v1/notifications/notif_user_a/read`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${otherUserToken}` },
      },
    );
    assert.equal(tamperRes.status, 403);
  });
});
