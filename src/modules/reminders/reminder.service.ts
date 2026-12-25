import { DateTime } from 'luxon';
import {
  RecurrenceRule,
  ReminderPriority,
  ReminderRecord,
} from '../../shared/types';
import { ReminderRepository } from './reminder.repository';
import { SchedulerService } from '../scheduler/scheduler.service';
import { computeNextOccurrence } from '../recurrence/recurrence.service';
import { writeAuditLog } from '../../database/audit';

export class ReminderService {
  constructor(
    private readonly reminderRepo: ReminderRepository,
    private readonly scheduler: SchedulerService
  ) {}

  async createReminder(params: {
    userId: string;
    title: string;
    description?: string | null;
    dueAt: Date;
    timezone: string;
    recurrenceRule?: RecurrenceRule | null;
    priority?: ReminderPriority;
    advanceMinutes?: number;
    sourceMessageId?: string | null;
    repeatUntilReply?: boolean;
    repeatIntervalMinutes?: number | null;
    ackKeyword?: string | null;
    maxNagAttempts?: number;
  }): Promise<{ reminder: ReminderRecord; conflicts: ReminderRecord[] }> {
    const conflicts = await this.reminderRepo.findPotentialConflicts(
      params.userId,
      params.dueAt,
      30
    );

    const reminder = await this.reminderRepo.create(params);
    await this.scheduler.scheduleReminder(reminder);

    await writeAuditLog({
      userId: params.userId,
      action: 'reminder.create',
      resourceType: 'reminder',
      resourceId: reminder.id,
      metadata: { title: reminder.title, dueAt: reminder.due_at },
    });

    return { reminder, conflicts };
  }

  async updateReminder(
    reminderId: string,
    userId: string,
    updates: {
      title?: string;
      description?: string | null;
      dueAt?: Date;
      timezone?: string;
      recurrenceRule?: RecurrenceRule | null;
      priority?: ReminderPriority;
      advanceMinutes?: number;
    }
  ): Promise<ReminderRecord | null> {
    const existing = await this.reminderRepo.findByIdForUser(reminderId, userId);
    if (!existing) return null;

    const effectiveTimezone = updates.timezone ?? existing.timezone;
    let nextRecurrence = updates.recurrenceRule;

    // Preserve wall-clock hour/minute update on recurring reminders when user reschedules dueAt
    if (
      updates.dueAt &&
      nextRecurrence === undefined &&
      existing.recurrence_rule
    ) {
      const localNew = DateTime.fromJSDate(updates.dueAt).setZone(effectiveTimezone);
      if (localNew.isValid) {
        nextRecurrence = {
          ...existing.recurrence_rule,
          hour: localNew.hour,
          minute: localNew.minute,
        };
      }
    }

    const updated = await this.reminderRepo.update(reminderId, userId, {
      ...updates,
      ...(nextRecurrence !== undefined ? { recurrenceRule: nextRecurrence } : {}),
      status: 'pending',
      snoozedUntil: null,
    });
    if (!updated) return null;

    await this.scheduler.scheduleReminder(updated);
    return updated;
  }

  async deleteReminder(reminderId: string, userId: string): Promise<ReminderRecord | null> {
    const existing = await this.reminderRepo.findByIdForUser(reminderId, userId);
    if (!existing) return null;

    await this.scheduler.cancelReminderJobs(existing);
    const deleted = await this.reminderRepo.update(reminderId, userId, {
      status: 'cancelled',
      bullmqJobId: null,
      advanceJobId: null,
    });

    await writeAuditLog({
      userId,
      action: 'reminder.delete',
      resourceType: 'reminder',
      resourceId: reminderId,
    });

    return deleted;
  }

  async clearRemindersByScope(
    userId: string,
    timezone: string,
    scope: 'all' | 'today' | 'tomorrow' | 'upcoming' | 'overdue' = 'all'
  ): Promise<number> {
    const items = await this.reminderRepo.listByScope(userId, timezone, scope, 200);
    let deletedCount = 0;

    for (const item of items) {
      await this.scheduler.cancelReminderJobs(item);
      const updated = await this.reminderRepo.update(item.id, userId, {
        status: 'cancelled',
        bullmqJobId: null,
        advanceJobId: null,
      });
      if (updated) deletedCount++;
    }

    if (deletedCount > 0) {
      await writeAuditLog({
        userId,
        action: 'reminder.clear_all',
        resourceType: 'reminder',
        metadata: { scope, deletedCount },
      });
    }

    return deletedCount;
  }

  async completeReminder(reminderId: string, userId: string): Promise<ReminderRecord | null> {
    const existing = await this.reminderRepo.findByIdForUser(reminderId, userId);
    if (!existing) return null;

    await this.scheduler.cancelReminderJobs(existing);
    return this.reminderRepo.update(reminderId, userId, {
      status: 'completed',
      completedAt: new Date(),
      bullmqJobId: null,
      advanceJobId: null,
    });
  }

  async snoozeReminder(
    reminderId: string,
    userId: string,
    snoozeMinutes: number
  ): Promise<ReminderRecord | null> {
    const existing = await this.reminderRepo.findByIdForUser(reminderId, userId);
    if (!existing) return null;

    const newDueAt = new Date(Date.now() + snoozeMinutes * 60_000);
    const updated = await this.reminderRepo.update(reminderId, userId, {
      dueAt: newDueAt,
      snoozedUntil: newDueAt,
      status: 'pending',
    });
    if (!updated) return null;

    await this.scheduler.scheduleReminder(updated);
    return updated;
  }

  /**
   * Called after a reminder's due notification is delivered:
   * - Persistent nag ("repeat until reply"): keeps rescheduling every `repeat_interval_minutes`
   *   until user acknowledges or `max_nag_attempts` (default 15) safety cap is reached.
   * - Recurring reminder: advances `due_at` to the next occurrence and reschedules.
   * - One-time reminder: marks as `sent`.
   */
  async handlePostDelivery(reminder: ReminderRecord): Promise<void> {
    const now = new Date();

    if (reminder.repeat_until_reply) {
      const nextAttempts = (reminder.nag_attempts ?? 0) + 1;
      const cap = reminder.max_nag_attempts ?? 15;
      if (nextAttempts < cap) {
        const intervalMins = Math.max(1, Math.min(120, reminder.repeat_interval_minutes ?? 2));
        const nextDue = new Date(now.getTime() + intervalMins * 60_000);
        const updated = await this.reminderRepo.update(reminder.id, reminder.user_id, {
          dueAt: nextDue,
          status: 'pending',
          lastTriggeredAt: now,
          nagAttempts: nextAttempts,
        });
        if (updated) {
          await this.scheduler.scheduleReminder(updated);
        }
        return;
      }
      // Safety cap reached -> stop nagging cleanly
      await this.reminderRepo.update(reminder.id, reminder.user_id, {
        status: 'sent',
        lastTriggeredAt: now,
        nagAttempts: nextAttempts,
        bullmqJobId: null,
        advanceJobId: null,
      });
      return;
    }

    if (reminder.recurrence_rule) {
      const nextDue = computeNextOccurrence(
        reminder.recurrence_rule,
        new Date(reminder.due_at),
        reminder.timezone,
        now
      );

      if (nextDue) {
        const updated = await this.reminderRepo.update(reminder.id, reminder.user_id, {
          dueAt: nextDue,
          status: 'pending',
          lastTriggeredAt: now,
        });
        if (updated) {
          await this.scheduler.scheduleReminder(updated);
        }
        return;
      }
    }

    await this.reminderRepo.update(reminder.id, reminder.user_id, {
      status: 'sent',
      lastTriggeredAt: now,
      bullmqJobId: null,
      advanceJobId: null,
    });
  }
}
