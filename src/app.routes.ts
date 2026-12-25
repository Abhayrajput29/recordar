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
}
