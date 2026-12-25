import { ReminderRecord } from '../../shared/types';
import { logger } from '../../config/logger';
import { buildAdvanceJobId, buildReminderJobId } from '../../utils/idempotency';
import { ReminderRepository } from '../reminders/reminder.repository';
import { getReminderNotificationsQueue } from './queues';

export interface SchedulerService {
  scheduleReminder(reminder: ReminderRecord): Promise<{
    dueJobId: string | null;
    advanceJobId: string | null;
  }>;
  cancelReminderJobs(reminder: Pick<ReminderRecord, 'id' | 'bullmq_job_id' | 'advance_job_id'>): Promise<void>;
  reconcilePendingReminders(): Promise<number>;
}

/**
 * Persistent BullMQ + Redis scheduler.
 * Never uses in-memory setTimeout/setInterval.
 * PostgreSQL remains the source of truth; `reconcilePendingReminders()`
 * restores any missing delayed jobs after a Redis flush or server restart.
 */
export class BullMQSchedulerService implements SchedulerService {
  constructor(private readonly reminderRepo: ReminderRepository) {}

  async scheduleReminder(reminder: ReminderRecord): Promise<{
    dueJobId: string | null;
    advanceJobId: string | null;
  }> {
    const queue = getReminderNotificationsQueue();

    // Cancel any existing jobs first to prevent stale duplicates
    await this.cancelReminderJobs(reminder);

    const nowMs = Date.now();
    const dueMs = new Date(reminder.due_at).getTime();
    const delayMs = Math.max(0, dueMs - nowMs);
    const dueJobId = buildReminderJobId(reminder.id, dueMs);

    await queue.add(
      'deliver-reminder',
      {
        reminderId: reminder.id,
        userId: reminder.user_id,
        kind: 'due',
        scheduledForIso: new Date(reminder.due_at).toISOString(),
      },
      {
        jobId: dueJobId,
        delay: delayMs,
      }
    );

    let advanceJobId: string | null = null;
    if (reminder.advance_minutes > 0) {
      const advanceTriggerMs = dueMs - reminder.advance_minutes * 60_000;
      if (advanceTriggerMs > nowMs + 5000) {
        advanceJobId = buildAdvanceJobId(reminder.id, advanceTriggerMs);
        await queue.add(
          'deliver-advance-reminder',
          {
            reminderId: reminder.id,
            userId: reminder.user_id,
            kind: 'advance',
            scheduledForIso: new Date(advanceTriggerMs).toISOString(),
          },
          {
            jobId: advanceJobId,
            delay: advanceTriggerMs - nowMs,
          }
        );
      }
    }

    await this.reminderRepo.setJobIds(reminder.id, dueJobId, advanceJobId);
    logger.info(
      { reminderId: reminder.id, dueJobId, advanceJobId, delayMs },
      'Scheduled reminder job in BullMQ'
    );

    return { dueJobId, advanceJobId };
  }

  async cancelReminderJobs(
    reminder: Pick<ReminderRecord, 'id' | 'bullmq_job_id' | 'advance_job_id'>
  ): Promise<void> {
    const queue = getReminderNotificationsQueue();
    const ids = [reminder.bullmq_job_id, reminder.advance_job_id].filter(
      (id): id is string => Boolean(id)
    );

    for (const id of ids) {
      try {
        const job = await queue.getJob(id);
        if (job) {
          await job.remove();
        }
      } catch (err) {
        logger.warn({ err, jobId: id, reminderId: reminder.id }, 'Failed to remove old BullMQ job');
      }
    }
  }

  async reconcilePendingReminders(): Promise<number> {
    const queue = getReminderNotificationsQueue();
    const pending = await this.reminderRepo.findAllPendingForRecovery();
    let restored = 0;

    for (const reminder of pending) {
      const existing = reminder.bullmq_job_id
        ? await queue.getJob(reminder.bullmq_job_id)
        : null;
      if (!existing) {
        await this.scheduleReminder(reminder);
        restored++;
      }
    }

    logger.info({ totalPending: pending.length, restored }, 'Scheduler recovery check complete');
    return restored;
  }
}
