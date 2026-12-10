import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

describe('Firestore Security Rules & Blueprint Integrity', () => {
  const rootDir = process.cwd();
  const blueprint = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8'),
  ) as { firestore: Record<string, unknown> };
  const rulesText = fs.readFileSync(
    path.join(rootDir, 'firestore.rules'),
    'utf8',
  );

  it('defines match blocks for all required collections including privateMedia and admins', () => {
    const requiredCollections = [
      'users',
      'admins',
      'reports',
      'privateEvidence',
      'privateMedia',
      'mediaAnalysis',
      'matchingProfiles',
      'verificationChallenges',
      'foundClaimsLock',
      'matches',
      'claims',
      'notifications',
      'agentJobs',
      'agentEvents',
      'recoveries',
    ];

    for (const col of requiredCollections) {
      assert.ok(
        Object.keys(blueprint.firestore).some((p) => p.startsWith(`/${col}/`)),
        `Blueprint missing collection /${col}`,
      );
      assert.ok(
        rulesText.includes(`match /${col}/`),
        `firestore.rules missing match block for /${col}`,
      );
    }
  });

  it('enforces default-deny, email verification, and non-admin user registration', () => {
    assert.ok(
      rulesText.includes('match /{document=**} {\n      allow read, write: if false;\n    }'),
      'Missing global default-deny rule',
    );
    assert.ok(
      rulesText.includes('request.auth.token.email_verified == true'),
      'Missing email_verified gate',
    );
    assert.ok(
      rulesText.includes("incoming().role == 'member'"),
      'Users creation must enforce non-privileged member role',
    );
  });

  it('isolates privateEvidence and privateMedia reads strictly to ownerUid or verified admin', () => {
    const privateBlockMatch = /match \/privateEvidence\/\{evidenceId\}\s*\{([\s\S]*?)\n\s*\}/.exec(
      rulesText,
    );
    assert.ok(privateBlockMatch, 'Missing privateEvidence block');
    const block = privateBlockMatch[1];
    assert.ok(
      block.includes('resource.data.ownerUid == request.auth.uid || isAdmin()'),
      'privateEvidence must restrict reads to ownerUid or admin',
    );
    assert.ok(
      !block.includes('allow read: if isSignedIn();'),
      'privateEvidence must never allow blanket signed-in reads',
    );

    const mediaBlockMatch = /match \/privateMedia\/\{mediaId\}\s*\{([\s\S]*?)\n\s*\}/.exec(
      rulesText,
    );
    assert.ok(mediaBlockMatch, 'Missing privateMedia block');
    const mediaBlock = mediaBlockMatch[1];
    assert.ok(
      mediaBlock.includes('resource.data.ownerUid == request.auth.uid || isAdmin()'),
      'privateMedia must restrict reads to ownerUid or admin',
    );
    assert.ok(
      !mediaBlock.includes('allow read: if isSignedIn();'),
      'privateMedia must never allow blanket signed-in reads',
    );
  });

  it('allows report owners to update or close active reports without altering immutable fields', () => {
    const reportsBlockMatch = /match \/reports\/\{reportId\}\s*\{([\s\S]*?)\n\s*\}/.exec(
      rulesText,
    );
    assert.ok(reportsBlockMatch, 'Missing reports block');
    const reportsBlock = reportsBlockMatch[1];
    assert.ok(
      reportsBlock.includes("incoming().status == 'closed'"),
      'reports update rule must allow owner to close active report',
    );
    assert.ok(
      reportsBlock.includes('incoming().reporterUid == existing().reporterUid'),
      'reports update rule must prevent reporterUid reassignment',
    );
  });
});
