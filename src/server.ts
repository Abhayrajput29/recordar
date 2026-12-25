import { getMissingIntegrationWarnings, loadConfig } from './config/env';
import { logger } from './config/logger';
import { buildApp } from './app';
import { closeDatabase } from './database/client';
import { closeQueues } from './modules/scheduler/queues';
import { registerRepeatableSummaryJobs, startWorkers } from './jobs/workers';

async function bootstrap(): Promise<void> {
  const config = loadConfig();

  for (const warning of getMissingIntegrationWarnings(config)) {
    logger.warn(warning);
  }

  const container = await buildApp();

  // Start BullMQ workers & recover pending reminder jobs from PostgreSQL
  const workers = startWorkers({
    incomingProcessor: container.incomingProcessor,
    reminderRepo: container.reminderRepo,
    reminderService: container.reminderService,
    userRepo: container.userRepo,
    prefsRepo: container.prefsRepo,
    proactiveService: container.proactiveService,
    notificationService: container.notificationService,
  });

  if (config.isDatabaseConfigured) {
    try {
      await container.scheduler.reconcilePendingReminders();
      await registerRepeatableSummaryJobs();
    } catch (err) {
      logger.error({ err }, 'Startup scheduler recovery failed (will retry on next restart)');
    }
  }

  await container.app.listen({ port: config.PORT, host: config.HOST });
  logger.info(
    { port: config.PORT, host: config.HOST, env: config.NODE_ENV },
    'Recordar server started'
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    await container.app.close();
    await workers.closeAll();
    await closeQueues();
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Fatal error during Recordar startup');
  process.exit(1);
});
