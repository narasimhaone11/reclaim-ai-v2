import fs from 'node:fs';
import path from 'node:path';
import { APP_SUPPORT } from '../../shared/constants/support.ts';

export interface FirebaseAppletConfigFile {
  projectId: string;
  firestoreDatabaseId: string;
}

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  geminiApiConfigured: boolean;
  firebaseConfigPresent: boolean;
  firebaseProjectId: string | null;
  firestoreDatabaseId: string | null;
  bootstrappedAdminEmail: string;
  supportEmail: string;
}

export function loadServerConfig(): ServerConfig {
  const rawPort = Number(process.env.PORT ?? 3000);
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3000;
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const geminiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  const geminiApiConfigured =
    geminiKey.length > 0 && geminiKey !== 'MY_GEMINI_API_KEY';

  const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let firebaseConfigPresent = false;
  let firebaseProjectId: string | null = null;
  let firestoreDatabaseId: string | null = null;

  if (fs.existsSync(firebaseConfigPath)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(firebaseConfigPath, 'utf8'),
      ) as Partial<FirebaseAppletConfigFile>;
      if (
        typeof parsed.projectId === 'string' &&
        parsed.projectId.length > 0 &&
        parsed.projectId !== 'remixed-project-id'
      ) {
        firebaseConfigPresent = true;
        firebaseProjectId = parsed.projectId;
        firestoreDatabaseId =
          typeof parsed.firestoreDatabaseId === 'string' &&
          parsed.firestoreDatabaseId.length > 0
            ? parsed.firestoreDatabaseId
            : '(default)';
      }
    } catch {
      firebaseConfigPresent = false;
    }
  }

  const bootstrappedAdminEmail = (
    process.env.BOOTSTRAPPED_ADMIN_EMAIL ?? 'gopinaidukoppula542@gmail.com'
  )
    .trim()
    .toLowerCase();

  const supportEmail = (
    process.env.SUPPORT_EMAIL ?? APP_SUPPORT.email
  )
    .trim()
    .toLowerCase();

  return {
    port,
    nodeEnv,
    isProduction: nodeEnv === 'production',
    geminiApiConfigured,
    firebaseConfigPresent,
    firebaseProjectId,
    firestoreDatabaseId,
    bootstrappedAdminEmail,
    supportEmail,
  };
}
