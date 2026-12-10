import crypto from 'node:crypto';

const EPHEMERAL_DEV_SEED = crypto.randomBytes(32);

export interface SealedVerificationPayload {
  reportId: string;
  clues: Array<{
    promptHint: string;
    secretDetail: string;
  }>;
  expectedSummary: string;
}

function getMasterSecretMaterial(): Buffer {
  const configured =
    process.env.VERIFICATION_SEAL_SECRET?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    '';

  return configured.length >= 8 && configured !== 'MY_GEMINI_API_KEY'
    ? Buffer.from(configured, 'utf8')
    : EPHEMERAL_DEV_SEED;
}

function deriveSealKey(purpose = 'aes-256-gcm-sealed-clues'): Buffer {
  const ikm = getMasterSecretMaterial();
  const derived = crypto.hkdfSync(
    'sha256',
    ikm,
    Buffer.from('reclaim-ai-verification-seal-salt-v1', 'utf8'),
    Buffer.from(purpose, 'utf8'),
    32,
  );
  return Buffer.from(derived);
}

export function sealVerificationPayload(payload: SealedVerificationPayload): string {
  const key = deriveSealKey('aes-256-gcm-sealed-clues');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `v1.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealVerificationPayload(blob: string): SealedVerificationPayload {
  const parts = blob.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid sealed verification payload format.');
  }

  const key = deriveSealKey('aes-256-gcm-sealed-clues');
  const iv = Buffer.from(parts[1], 'base64url');
  const authTag = Buffer.from(parts[2], 'base64url');
  const ciphertext = Buffer.from(parts[3], 'base64url');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as SealedVerificationPayload;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Generates a cryptographically random 6-digit numeric recovery code (e.g. "482913").
 */
export function generateRecoveryCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function generatePickupCode(): string {
  return generateRecoveryCode();
}

/**
 * Computes a server-keyed HMAC-SHA256 hash of a 6-digit recovery code scoped to recoveryId & claimId.
 */
export function hmacAuthorizationCode(
  code: string,
  recoveryId: string,
  claimId: string,
): string {
  const normalized = code.trim();
  const key = deriveSealKey('hmac-sha256-recovery-code-v2');
  return crypto
    .createHmac('sha256', key)
    .update(`${recoveryId}:${claimId}:${normalized}`)
    .digest('hex');
}

export function hashAuthorizationCode(
  code: string,
  recoveryId = '',
  claimId = '',
): string {
  if (recoveryId && claimId) {
    return hmacAuthorizationCode(code, recoveryId, claimId);
  }
  const normalized = code.trim().toUpperCase();
  return sha256Hex(`reclaim-handover-v1:${normalized}`);
}

export function verifyAuthorizationCodeHmac(
  candidateCode: string,
  storedHash: string,
  recoveryId: string,
  claimId: string,
): boolean {
  const normalized = candidateCode.trim();
  if (!/^\d{6}$/.test(normalized) || !storedHash) {
    return false;
  }
  const expectedHex = hmacAuthorizationCode(normalized, recoveryId, claimId);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (expectedBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, storedBuf);
}

/**
 * Encrypts the 6-digit recovery code bound to recoveryId + ownerUid so only the verified owner
 * can view it on their Recovery card prior to handover completion or expiration.
 */
export function sealRecoveryCode(
  code: string,
  recoveryId: string,
  ownerUid: string,
): string {
  const key = deriveSealKey('aes-256-gcm-recovery-code-v2');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${recoveryId}:${ownerUid}`, 'utf8'));
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(code.trim(), 'utf8')),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `rc2.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealRecoveryCode(
  blob: string,
  recoveryId: string,
  ownerUid: string,
): string | null {
  try {
    const parts = blob.split('.');
    if (parts.length !== 4 || parts[0] !== 'rc2') {
      return null;
    }
    const key = deriveSealKey('aes-256-gcm-recovery-code-v2');
    const iv = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`${recoveryId}:${ownerUid}`, 'utf8'));
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}
