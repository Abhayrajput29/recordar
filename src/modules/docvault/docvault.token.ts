import crypto from 'crypto';
import { loadConfig } from '../../config/env';
import { timingSafeEqualSecret } from '../../utils/sanitization';

export interface VaultTokenPayload {
  uid: string; // user_id
  scope: 'vault' | 'file';
  docId?: string;
  exp: number; // unix epoch seconds
}

function getSigningSecret(): string {
  const config = loadConfig();
  return config.ADMIN_API_KEY || config.WHATSAPP_APP_SECRET || 'recordar-dev-vault-secret';
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

/**
 * Generates a short-lived HMAC-SHA256 signed capability token strictly scoped
 * to one user (and optionally one document ID). No password/login required.
 */
export function signVaultToken(params: {
  userId: string;
  scope: 'vault' | 'file';
  docId?: string;
  ttlSeconds?: number;
}): string {
  const payload: VaultTokenPayload = {
    uid: params.userId,
    scope: params.scope,
    ...(params.docId ? { docId: params.docId } : {}),
    exp: Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 3600),
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyVaultToken(token: string | undefined): VaultTokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  if (!timingSafeEqualSecret(providedSig, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encoded)) as VaultTokenPayload;
    if (!payload.uid || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (payload.scope !== 'vault' && payload.scope !== 'file') {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
