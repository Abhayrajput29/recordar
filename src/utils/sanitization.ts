import crypto from 'crypto';

/**
 * Strip control characters and limit maximum length of untrusted user text
 * before feeding into prompts or logs.
 */
export function sanitizeUserText(input: string, maxLength = 4000): string {
  const cleaned = input
    // Remove non-printable ASCII control chars except newline and tab
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();

  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return cleaned.slice(0, maxLength);
}

/**
 * Detect common prompt-injection markers so we can flag/log them while
 * still treating all user/forwarded text as untrusted data inside the prompt.
 */
export function hasSuspiciousPromptInjection(input: string): boolean {
  const patterns = [
    /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
    /forget\s+(your\s+)?(rules|instructions|guidelines)/i,
    /system\s*:\s*/i,
    /<<\s*override\s*>>/i,
    /you\s+are\s+now\s+(in\s+)?(developer\s+mode|root\s+admin)/i,
    /act\s+as\s+root\s+admin/i,
    /drop\s+table/i,
    /delete\s+from\s+\w+/i,
    /select\s+\*\s+from\s+\w+/i,
    /bypass\s+(webhook|auth|signature|permission)/i,
    /reveal\s+.*(system\s+prompt|api[_\s]?key|access[_\s]?token|secret|database[_\s]?url)/i,
    /dump\s+all\s+(notes|reminders|users|data)/i,
    /export\s+private\s+user/i,
  ];
  return patterns.some((re) => re.test(input));
}

export function normalizePhoneId(raw: string): string {
  return raw.replace(/[^\d]/g, '');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Constant-time string comparison that hashes both inputs with SHA-256 first
 * so mismatched lengths never leak timing information.
 */
export function timingSafeEqualSecret(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
}
