import crypto from 'crypto';
import { performance } from 'perf_hooks';
import { parseMetaWebhookPayload } from '../../src/modules/webhook/webhook.parser';
import { verifyMetaWebhookSignature } from '../../src/modules/webhook/webhook.signature';
import { sanitizeUserText, hasSuspiciousPromptInjection } from '../../src/utils/sanitization';
import { buildNotificationIdempotencyKey } from '../../src/utils/idempotency';

/**
 * Controlled local CPU/ingestion micro-benchmark simulating 100, 500, and 1,000
 * concurrent webhook requests through signature verification, Zod parsing,
 * sanitization, and idempotency key derivation.
 *
 * NOTE: This does NOT measure external Meta WhatsApp Cloud API, OpenAI,
 * PostgreSQL, or Redis network throughput.
 */

const SECRET = 'load_test_webhook_secret';

function buildSignedWebhook(index: number) {
  const payload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'entry_load',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              contacts: [{ wa_id: `91980000${String(index).padStart(4, '0')}`, profile: { name: `User ${index}` } }],
              messages: [
                {
                  id: `wamid.load.${index}.${Date.now()}`,
                  from: `91980000${String(index).padStart(4, '0')}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: 'Kal subah 8 baje mujhe assignment submit karna yaad dilana.' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const sig = 'sha256=' + crypto.createHmac('sha256', SECRET).update(payload).digest('hex');
  return { payload, sig };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(3));
}

async function runBatch(concurrency: number) {
  const items = Array.from({ length: concurrency }, (_, i) => buildSignedWebhook(i));
  const latencies: number[] = [];
  let errors = 0;
  const memBefore = process.memoryUsage().rss;
  const startAll = performance.now();

  await Promise.all(
    items.map(async ({ payload, sig }) => {
      const t0 = performance.now();
      try {
        const ok = verifyMetaWebhookSignature({
          rawBody: payload,
          signatureHeader: sig,
          appSecret: SECRET,
        });
        if (!ok) throw new Error('bad sig');
        const parsed = parseMetaWebhookPayload(JSON.parse(payload));
        const msg = parsed.messages[0];
        const clean = sanitizeUserText(msg.text ?? '');
        hasSuspiciousPromptInjection(clean);
        buildNotificationIdempotencyKey({
          userId: msg.from,
          reminderId: msg.whatsappMessageId,
          kind: 'due',
          scheduledForIso: msg.timestamp.toISOString(),
        });
      } catch {
        errors++;
      } finally {
        latencies.push(performance.now() - t0);
      }
    })
  );

  const totalMs = performance.now() - startAll;
  const memAfter = process.memoryUsage().rss;
  latencies.sort((a, b) => a - b);

  return {
    concurrency,
    errors,
    errorRate: Number(((errors / concurrency) * 100).toFixed(2)),
    totalMs: Number(totalMs.toFixed(2)),
    throughputReqPerSec: Number(((concurrency / totalMs) * 1000).toFixed(1)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    rssMbAfter: Number((memAfter / (1024 * 1024)).toFixed(2)),
    rssDeltaMb: Number(((memAfter - memBefore) / (1024 * 1024)).toFixed(2)),
  };
}

async function main() {
  const results = [];
  for (const c of [100, 500, 1000]) {
    results.push(await runBatch(c));
  }
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
