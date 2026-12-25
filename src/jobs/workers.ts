import { UnrecoverableError, Worker } from 'bullmq';
import { DateTime } from 'luxon';
import { logger } from '../config/logger';
import { ExternalServiceError } from '../shared/errors';
import {
  getRedisConnection,
  getReminderNotificationsQueue,
  INCOMING_MESSAGES_QUEUE,
  IncomingMessageJobData,
  REMINDER_NOTIFICATIONS_QUEUE,
  ReminderNotificationJobData,
  SummaryJobData,
} from '../modules/scheduler/queues';
import { IncomingMessageProcessor } from '../modules/messaging/incoming-message.processor';
import { ReminderRepository } from '../modules/reminders/reminder.repository';
import { ReminderService } from '../modules/reminders/reminder.service';
import { UserRepository } from '../modules/users/user.repository';
import { NotificationService } from '../modules/notifications/notification.service';
import { PreferencesRepository } from '../modules/preferences/preferences.repository';
import { ProactiveService } from '../modules/proactive/proactive.service';

export interface WorkersDeps {
  incomingProcessor: IncomingMessageProcessor;
  reminderRepo: ReminderRepository;
  reminderService: ReminderService;
  userRepo: UserRepository;
  prefsRepo: PreferencesRepository;
  proactiveService: ProactiveService;
  notificationService: NotificationService;
}

export interface ActiveWorkers {
  incomingWorker: Worker<IncomingMessageJobData>;
  notificationWorker: Worker<ReminderNotificationJobData | SummaryJobData>;
  closeAll: () => Promise<void>;
}

export function startWorkers(deps: WorkersDeps): ActiveWorkers {
  const connection = getRedisConnection();

  const incomingWorker = new Worker<IncomingMessageJobData>(
    INCOMING_MESSAGES_QUEUE,
    async (job) => {
      logger.info(
        { jobId: job.id, messageId: job.data.message.whatsappMessageId },
        'Processing incoming WhatsApp message job'
      );
      await deps.incomingProcessor.process(job.data);
    },
    {
      connection,
      concurrency: 5,
    }
  );

  incomingWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Incoming message worker job failed');
  });

  const notificationWorker = new Worker<ReminderNotificationJobData | SummaryJobData>(
    REMINDER_NOTIFICATIONS_QUEUE,
    async (job) => {
      if (job.data.kind === 'daily_summary' || job.data.kind === 'weekly_summary') {
        await processSummaryTick(job.data.kind, deps);
        return;
      }

      const { reminderId, userId, kind, scheduledForIso } =
        job.data as ReminderNotificationJobData;
      const reminder = await deps.reminderRepo.findByIdForUser(reminderId, userId);
      if (!reminder || reminder.status !== 'pending') {
        logger.info(
          { reminderId, status: reminder?.status },
          'Skipping notification job for inactive reminder'
        );
        return;
      }

      const user = await deps.userRepo.findById(userId);
      if (!user) return;

      try {
        const outcome = await deps.notificationService.deliverReminder({
          user,
          reminder,
          kind,
          scheduledForIso,
        });

        if (kind === 'due' && (outcome.status === 'sent' || outcome.status === 'skipped')) {
          await deps.reminderService.handlePostDelivery(reminder);
        }
      } catch (err) {
        if (err instanceof ExternalServiceError && !err.retryable) {
          throw new UnrecoverableError(err.message);
        }
        throw err;
      }
    },
    {
      connection,
      concurrency: 5,
    }
  );

  notificationWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Notification worker job failed');
  });

  return {
    incomingWorker,
    notificationWorker,
    closeAll: async () => {
      await incomingWorker.close();
      await notificationWorker.close();
    },
  };
}

/**
 * Registers persistent repeatable summary checks (every 15 minutes).
 */
export async function registerRepeatableSummaryJobs(): Promise<void> {
  const queue = getReminderNotificationsQueue();
  await queue.add(
    'daily-summary-tick',
    { kind: 'daily_summary' },
    {
      jobId: 'repeatable-daily-summary-tick',
      repeat: { pattern: '*/15 * * * *' },
    }
  );
  await queue.add(
    'weekly-summary-tick',
    { kind: 'weekly_summary' },
    {
      jobId: 'repeatable-weekly-summary-tick',
      repeat: { pattern: '*/15 * * * *' },
    }
  );
}

function isWithinSummaryWindow(localNow: DateTime, hhMm: string, windowMinutes = 15): boolean {
  const [h, m] = hhMm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return false;
  const nowMinutes = localNow.hour * 60 + localNow.minute;
  const targetMinutes = h * 60 + m;
  const diff = (nowMinutes - targetMinutes + 1440) % 1440;
  return diff >= 0 && diff < windowMinutes;
}

async function processSummaryTick(
  kind: 'daily_summary' | 'weekly_summary',
  deps: WorkersDeps
): Promise<void> {
  const nowUtc = DateTime.utc();

  if (kind === 'daily_summary') {
    const subscribers = await deps.prefsRepo.listUsersWithDailySummary();
    for (const sub of subscribers) {
      const localNow = nowUtc.setZone(sub.timezone);
      if (isWithinSummaryWindow(localNow, sub.daily_summary_time, 15)) {
        const user = await deps.userRepo.findById(sub.user_id);
        if (!user) continue;
        const body = await deps.proactiveService.buildDailySummary(
          sub.user_id,
          sub.timezone,
          sub.preferred_language
        );
        if (!body) continue;
        await deps.notificationService.deliverSummary({
          user,
          kind: 'daily_summary',
          bodyText: body,
          periodKey: localNow.toFormat('yyyy-LL-dd'),
        });
      }
    }
  } else {
    const subscribers = await deps.prefsRepo.listUsersWithWeeklySummary();
    for (const sub of subscribers) {
      const localNow = nowUtc.setZone(sub.timezone);
      // Luxon weekday: 1=Mon..7=Sun; our schema: 0=Sun..6=Sat
      const dow = localNow.weekday % 7;
      if (dow === sub.weekly_summary_day && isWithinSummaryWindow(localNow, sub.weekly_summary_time, 15)) {
        const user = await deps.userRepo.findById(sub.user_id);
        if (!user) continue;
        const body = await deps.proactiveService.buildWeeklySummary(
          sub.user_id,
          sub.timezone,
          sub.preferred_language
        );
        if (!body) continue;
        await deps.notificationService.deliverSummary({
          user,
          kind: 'weekly_summary',
          bodyText: body,
          periodKey: localNow.toFormat("kkkk-'W'WW"),
        });
      }
    }
  }
}
