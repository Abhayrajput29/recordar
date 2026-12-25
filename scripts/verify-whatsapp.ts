import 'dotenv/config';
import { loadConfig } from '../src/config/env';

/**
 * Live Meta WhatsApp Business Cloud API preflight check.
 * Queries phone number metadata (read-only, sends NO messages).
 * Never prints WHATSAPP_ACCESS_TOKEN or WHATSAPP_APP_SECRET.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.WHATSAPP_PHONE_NUMBER_ID || !config.WHATSAPP_ACCESS_TOKEN) {
    console.error('BLOCKED: WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN is not set.');
    process.exit(2);
  }

  const url = `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${encodeURIComponent(
    config.WHATSAPP_PHONE_NUMBER_ID
  )}?fields=id,display_phone_number,verified_name,quality_rating`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}` },
    signal: AbortSignal.timeout(config.WHATSAPP_TIMEOUT_MS),
  });
  const body = await res.json().catch(() => ({}));
  console.log(JSON.stringify({ httpStatus: res.status, ok: res.ok, phoneMeta: res.ok ? body : { error: 'Graph API rejected request' } }, null, 2));
  if (!res.ok) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
