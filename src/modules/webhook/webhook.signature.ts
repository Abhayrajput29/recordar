import crypto from 'crypto';
import { timingSafeEqualHex } from '../../utils/sanitization';

/**
 * Verifies Meta's `X-Hub-Signature-256` HMAC-SHA256 webhook signature
 * against the raw request body.
 */
export function verifyMetaWebhookSignature(params: {
  rawBody: Buffer | string;
  signatureHeader: string | undefined;
  appSecret: string | undefined;
}): boolean {
  if (!params.appSecret || !params.signatureHeader) {
    return false;
  }

  const prefix = 'sha256=';
  if (!params.signatureHeader.startsWith(prefix)) {
    return false;
  }

  const providedHash = params.signatureHeader.slice(prefix.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHash)) {
    return false;
  }

  const expectedHash = crypto
    .createHmac('sha256', params.appSecret)
    .update(params.rawBody)
    .digest('hex');

  return timingSafeEqualHex(providedHash, expectedHash);
}
