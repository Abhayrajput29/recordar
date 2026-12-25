import IORedis from 'ioredis';
import { Queue } from 'bullmq';
import { loadConfig } from '../../config/env';
import { logger } from '../../config/logger';
import { NormalizedIncomingMessage } from '../whatsapp/whatsapp.types';

export const INCOMING_MESSAGES_QUEUE = 'recordar-incoming-messages';
export const REMINDER_NOTIFICATIONS_QUEUE = 'recordar-reminder-notifications';

export interface IncomingMessageJobData {
  messageRecordId: string;
  userId: string;
  message: NormalizedIncomingMessage;
}

export interface ReminderNotificationJobData {
  reminderId: string;
  userId: string;
  kind: 'due' | 'advance';
  scheduledForIso: string;
}

export interface SummaryJobData {
  kind: 'daily_summary' | 'weekly_summary';
}

let sharedConnection: IORedis | null = null;
let incomingQueue: Queue<IncomingMessageJobData> | null = null;
let notificationQueue: Queue<ReminderNotificationJobData | SummaryJobData> | null = null;

export function getRedisConnection(): IORedis {
  if (sharedConnection) {
    return sharedConnection;
  }
  const config = loadConfig();
  sharedConnection = new IORedis(config.REDIS_URL, {
    maxRetriesPerRequest: null, // required by BullMQ
    enableReadyCheck: true,
    lazyConnect: false,
  });

  sharedConnection.on('error', (err) => {
    logger.error({ err }, 'Redis connection error');
  });

  return sharedConnection;
}

export function getIncomingMessagesQueue(): Queue<IncomingMessageJobData> {
  if (!incomingQueue) {
    incomingQueue = new Queue<IncomingMessageJobData>(INCOMING_MESSAGES_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 24 * 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
      },
    });
  }
  return incomingQueue;
}

export function getReminderNotificationsQueue(): Queue<
  ReminderNotificationJobData | SummaryJobData
> {
  if (!notificationQueue) {
    notificationQueue = new Queue<ReminderNotificationJobData | SummaryJobData>(
      REMINDER_NOTIFICATIONS_QUEUE,
      {
        connection: getRedisConnection(),
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: { age: 7 * 24 * 3600, count: 2000 },
          removeOnFail: { age: 14 * 24 * 3600, count: 5000 },
        },
      }
    );
  }
  return notificationQueue;
}

export async function closeQueues(): Promise<void> {
  await incomingQueue?.close();
  await notificationQueue?.close();
  incomingQueue = null;
  notificationQueue = null;
  if (sharedConnection) {
    await sharedConnection.quit().catch(() => undefined);
    sharedConnection = null;
  }
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const pong = await getRedisConnection().ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}
