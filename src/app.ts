import Fastify, { FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import rawBody from 'fastify-raw-body';
import { loadConfig } from './config/env';
import { logger } from './config/logger';
import { globalErrorHandler } from './middleware/error-handler';
import { registerWebhookRoutes } from './modules/webhook/webhook.routes';
import { registerSystemRoutes } from './app.routes';
import { UserRepository } from './modules/users/user.repository';
import { PreferencesRepository } from './modules/preferences/preferences.repository';
import { MessageRepository } from './modules/messaging/message.repository';
import { PendingActionRepository } from './modules/messaging/pending-action.repository';
import { ReminderRepository } from './modules/reminders/reminder.repository';
import { NotesRepository } from './modules/notes/notes.repository';
import { NotificationLogRepository } from './modules/notifications/notification-log.repository';
import { BullMQSchedulerService } from './modules/scheduler/scheduler.service';
import { ReminderService } from './modules/reminders/reminder.service';
import { NotesService } from './modules/notes/notes.service';
import { ProactiveService } from './modules/proactive/proactive.service';
import { OpenAIIntentEngine } from './modules/ai/ai.engine';
import { TranscriptionService } from './modules/transcription/transcription.service';
import { MediaExtractionService } from './modules/transcription/media-extraction.service';
import { WhatsAppClient } from './modules/whatsapp/whatsapp.client';
import { NotificationService } from './modules/notifications/notification.service';
import { IncomingMessageProcessor } from './modules/messaging/incoming-message.processor';
import { DocVaultRepository } from './modules/docvault/docvault.repository';
import { DocVaultExtractor } from './modules/docvault/docvault.extractor';
import { DocVaultService } from './modules/docvault/docvault.service';
import { registerDocVaultRoutes } from './modules/docvault/docvault.routes';
import { ExpenseRepository } from './modules/expenses/expenses.repository';
import { ExpenseService } from './modules/expenses/expenses.service';

export interface AppContainer {
  app: FastifyInstance;
  userRepo: UserRepository;
  prefsRepo: PreferencesRepository;
  messageRepo: MessageRepository;
  pendingActionRepo: PendingActionRepository;
  reminderRepo: ReminderRepository;
  notesRepo: NotesRepository;
  notificationLogs: NotificationLogRepository;
  scheduler: BullMQSchedulerService;
  reminderService: ReminderService;
  notesService: NotesService;
  proactiveService: ProactiveService;
  notificationService: NotificationService;
  incomingProcessor: IncomingMessageProcessor;
  docVaultService: DocVaultService;
  expenseService: ExpenseService;
}

export async function buildApp(): Promise<AppContainer> {
  const config = loadConfig();

  const app = Fastify({
    loggerInstance: logger,
    bodyLimit: config.MAX_WEBHOOK_BODY_BYTES,
    trustProxy: true,
  }) as unknown as FastifyInstance;

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_MAX,
    timeWindow: config.RATE_LIMIT_WINDOW,
  });
  await app.register(rawBody, {
    field: 'rawBody',
    global: false,
    encoding: false,
    runFirst: true,
  });

  app.setErrorHandler(globalErrorHandler);

  // Wire modular dependency container
  const userRepo = new UserRepository();
  const prefsRepo = new PreferencesRepository();
  const messageRepo = new MessageRepository();
  const pendingActionRepo = new PendingActionRepository();
  const reminderRepo = new ReminderRepository();
  const notesRepo = new NotesRepository();
  const notificationLogs = new NotificationLogRepository();

  const scheduler = new BullMQSchedulerService(reminderRepo);
  const reminderService = new ReminderService(reminderRepo, scheduler);
  const notesService = new NotesService(notesRepo);
  const proactiveService = new ProactiveService(reminderRepo);

  const aiEngine = new OpenAIIntentEngine();
  const transcriptionService = new TranscriptionService();
  const mediaExtractionService = new MediaExtractionService();
  const whatsappClient = new WhatsAppClient();
  const notificationService = new NotificationService(
    whatsappClient,
    notificationLogs,
    messageRepo
  );

  const docVaultRepo = new DocVaultRepository();
  const docVaultExtractor = new DocVaultExtractor();
  const docVaultService = new DocVaultService(
    docVaultRepo,
    docVaultExtractor,
    reminderService
  );

  const expenseRepo = new ExpenseRepository();
  const expenseService = new ExpenseService(expenseRepo);

  const incomingProcessor = new IncomingMessageProcessor({
    userRepo,
    prefsRepo,
    messageRepo,
    pendingActionRepo,
    reminderRepo,
    reminderService,
    notesService,
    proactiveService,
    aiEngine,
    transcriptionService,
    mediaExtractionService,
    whatsappClient,
    notificationService,
    docVaultService,
    expenseService,
  });

  await registerSystemRoutes(app, { notificationLogs, scheduler });
  await registerWebhookRoutes(app, { userRepo, messageRepo, notificationLogs });
  await registerDocVaultRoutes(app, docVaultService);

  return {
    app,
    userRepo,
    prefsRepo,
    messageRepo,
    pendingActionRepo,
    reminderRepo,
    notesRepo,
    notificationLogs,
    scheduler,
    reminderService,
    notesService,
    proactiveService,
    notificationService,
    incomingProcessor,
    docVaultService,
    expenseService,
  };
}
