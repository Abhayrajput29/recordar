import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { checkDatabaseHealth } from './database/client';
import { checkRedisHealth } from './modules/scheduler/queues';
import { getMissingIntegrationWarnings, loadConfig } from './config/env';
import { requireAdminApiKey } from './middleware/auth';
import { NotificationLogRepository } from './modules/notifications/notification-log.repository';
import { SchedulerService } from './modules/scheduler/scheduler.service';

export interface SystemRouteDeps {
  notificationLogs: NotificationLogRepository;
  scheduler: SchedulerService;
}

export async function registerSystemRoutes(
  app: FastifyInstance,
  deps: SystemRouteDeps
): Promise<void> {
  app.get('/health', async (_request, reply) => {
    const config = loadConfig();
    const [dbOk, redisOk] = await Promise.all([
      config.isDatabaseConfigured ? checkDatabaseHealth() : Promise.resolve(false),
      checkRedisHealth(),
    ]);

    const status = dbOk && redisOk ? 'ok' : 'degraded';
    return reply.code(status === 'ok' ? 200 : 503).send({
      status,
      service: 'recordar',
      timestamp: new Date().toISOString(),
      dependencies: {
        database: dbOk ? 'ok' : 'unavailable',
        redis: redisOk ? 'ok' : 'unavailable',
        whatsappConfigured: config.isWhatsAppConfigured,
        openaiConfigured: config.isOpenAIConfigured,
      },
      warnings: getMissingIntegrationWarnings(config),
    });
  });

  // Public Privacy Policy & Terms pages (required by Meta to switch App Mode -> Live)
  app.get('/privacy', async (_request, reply) => {
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Recordar — Privacy Policy</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 760px; margin: 40px auto; padding: 0 20px; line-height: 1.65; color: #111827; }
    h1 { font-size: 1.9rem; margin-bottom: 0.2rem; }
    h2 { margin-top: 1.8rem; font-size: 1.2rem; }
    .meta { color: #6b7280; font-size: 0.9rem; margin-bottom: 2rem; }
    ul { padding-left: 1.2rem; }
  </style>
</head>
<body>
  <h1>Recordar — Privacy Policy</h1>
  <p class="meta">Last updated: December 25, 2026</p>
  <p>Recordar is a WhatsApp-based personal reminder, alarm, and notes assistant operating on the official Meta WhatsApp Business Cloud API.</p>
  <h2>1. Information We Collect</h2>
  <ul>
    <li>Your WhatsApp phone number identifier and optional display name.</li>
    <li>Messages, voice notes, images, and documents you choose to send to Recordar.</li>
    <li>Reminders, recurrence rules, personal notes, and preferences (timezone, language, summary settings) you create.</li>
    <li>Delivery status logs required to prevent duplicate notifications and ensure reliability.</li>
  </ul>
  <h2>2. How We Use Your Information</h2>
  <p>We process your messages strictly to understand your requests, schedule and deliver reminders, transcribe voice notes, extract text from forwarded images/documents, and answer questions about your own saved reminders and notes. Temporary voice note audio files are deleted after processing.</p>
  <h2>3. Third-Party Processors</h2>
  <ul>
    <li><strong>Meta WhatsApp Business Cloud API</strong> — message transport and delivery.</li>
    <li><strong>Supabase PostgreSQL</strong> — encrypted database storage with row-level security and per-user isolation.</li>
    <li><strong>Redis / BullMQ on Railway</strong> — persistent job scheduling.</li>
    <li><strong>Configured AI / Transcription Providers</strong> — intent understanding, OCR, and speech-to-text transcription.</li>
  </ul>
  <h2>4. Your Rights (Export &amp; Deletion)</h2>
  <p>You control your data directly inside WhatsApp at any time:</p>
  <ul>
    <li>Send <code>Export my data</code> to receive a summary of your stored reminders and notes.</li>
    <li>Send <code>Delete all reminders</code> or <code>Clear all notes</code> to remove your items immediately.</li>
  </ul>
  <h2>5. Security</h2>
  <p>All webhook requests are verified with HMAC-SHA256 signatures, database queries are strictly isolated per user identifier, and secrets are never exposed in logs or client responses.</p>
  <h2>6. Contact</h2>
  <p>For privacy requests or data deletion inquiries, contact the operator of this Recordar deployment.</p>
</body>
</html>`;
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  app.get('/terms', async (_request, reply) => {
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Recordar — Terms of Service</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 760px; margin: 40px auto; padding: 0 20px; line-height: 1.65; color: #111827; }
    h1 { font-size: 1.9rem; margin-bottom: 0.2rem; }
    .meta { color: #6b7280; font-size: 0.9rem; margin-bottom: 2rem; }
  </style>
</head>
<body>
  <h1>Recordar — Terms of Service</h1>
  <p class="meta">Last updated: December 25, 2026</p>
  <p>Recordar provides automated reminder, alarm, and personal note assistance over WhatsApp on an "as-is" basis. Message delivery outside Meta's 24-hour customer service window depends on Meta template approvals and platform availability. Do not rely exclusively on Recordar for critical medical, emergency, or safety-sensitive alerts.</p>
  <p>You may stop using Recordar and delete your stored reminders and notes at any time directly through WhatsApp.</p>
</body>
</html>`;
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  app.get('/health/live', async () => ({ status: 'alive' }));

  // Admin: register/update Meta WhatsApp template approval status
  app.post(
    '/api/admin/templates',
    { preHandler: requireAdminApiKey },
    async (request, reply) => {
      const schema = z.object({
        name: z.string().min(1),
        language: z.string().default('en_US'),
        category: z.string().default('UTILITY'),
        approvalStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED']),
        bodyPreview: z.string().optional(),
      });

      const body = schema.parse(request.body);
      const record = await deps.notificationLogs.upsertTemplate(body);
      return reply.code(200).send({ template: record });
    }
  );

  // Admin: manually trigger scheduler recovery from PostgreSQL
  app.post(
    '/api/admin/scheduler/reconcile',
    { preHandler: requireAdminApiKey },
    async () => {
      const restored = await deps.scheduler.reconcilePendingReminders();
      return { restored };
    }
  );

  // Admin: sync WhatsApp template approval statuses from Meta Graph API
  app.post(
    '/api/admin/templates/sync',
    { preHandler: requireAdminApiKey },
    async (_request, reply) => {
      const config = loadConfig();
      const wabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
      if (!config.WHATSAPP_ACCESS_TOKEN || !wabaId) {
        return reply.code(503).send({
          error: 'WHATSAPP_ACCESS_TOKEN or WHATSAPP_BUSINESS_ACCOUNT_ID is not configured.',
        });
      }

      const res = await fetch(
        `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${encodeURIComponent(
          wabaId
        )}/message_templates?fields=name,status,language,category`,
        {
          headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}` },
          signal: AbortSignal.timeout(config.WHATSAPP_TIMEOUT_MS),
        }
      );
      if (!res.ok) {
        return reply.code(502).send({ error: `Meta Graph API returned HTTP ${res.status}` });
      }

      const data = (await res.json()) as {
        data?: Array<{
          name: string;
          status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED';
          language: string;
          category: string;
        }>;
      };

      const synced = [];
      for (const t of data.data ?? []) {
        if (!t.name.startsWith('recordar_')) continue;
        const record = await deps.notificationLogs.upsertTemplate({
          name: t.name,
          language: t.language,
          category: t.category,
          approvalStatus: t.status,
        });
        synced.push({ name: record.name, language: record.language, status: record.approval_status });
      }
      return { synced };
    }
  );
}
