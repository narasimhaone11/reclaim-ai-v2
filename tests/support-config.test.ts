import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadServerConfig } from '../src/server/config/env.ts';
import { APP_SUPPORT } from '../src/shared/constants/support.ts';

describe('Support email configuration & cloud preservation', () => {
  it('uses fluxxwave2m1@gmail.com for application support metadata and server config', () => {
    assert.equal(APP_SUPPORT.email, 'fluxxwave2m1@gmail.com');
    assert.equal(APP_SUPPORT.mailtoHref, 'mailto:fluxxwave2m1@gmail.com');

    const config = loadServerConfig();
    assert.equal(config.supportEmail, 'fluxxwave2m1@gmail.com');
  });

  it('preserves existing Firebase project, database, OAuth client, and admin credentials', () => {
    const config = loadServerConfig();
    assert.equal(config.firebaseConfigPresent, true);
    assert.equal(config.firebaseProjectId, 'gen-lang-client-0650592969');
    assert.equal(
      config.firestoreDatabaseId,
      'ai-studio-reclaimai-9433f81d-daef-4a5e-85b7-ef0917962eb3',
    );
    assert.equal(config.bootstrappedAdminEmail, 'gopinaidukoppula542@gmail.com');

    const firebaseConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'),
    ) as {
      projectId: string;
      firestoreDatabaseId: string;
      authDomain: string;
      oAuthClientId: string;
    };

    assert.equal(firebaseConfig.projectId, 'gen-lang-client-0650592969');
    assert.equal(
      firebaseConfig.firestoreDatabaseId,
      'ai-studio-reclaimai-9433f81d-daef-4a5e-85b7-ef0917962eb3',
    );
    assert.equal(firebaseConfig.authDomain, 'gen-lang-client-0650592969.firebaseapp.com');
    assert.ok(firebaseConfig.oAuthClientId.endsWith('.apps.googleusercontent.com'));
    assert.equal(Object.hasOwn(firebaseConfig, 'apiKey'), false);
  });

  it('syncs metadata.json and index.html with the updated support email without renaming the app', () => {
    const metadata = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'metadata.json'), 'utf8'),
    ) as {
      name: string;
      supportEmail: string;
      majorCapabilities: string[];
    };

    assert.equal(metadata.name, 'Reclaim AI');
    assert.equal(metadata.supportEmail, 'fluxxwave2m1@gmail.com');
    assert.ok(metadata.majorCapabilities.includes('MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API'));

    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    assert.ok(html.includes('content="fluxxwave2m1@gmail.com"'));
  });
});
