import { DateTime } from 'luxon';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/database/audit', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

import { ReminderService } from '../../src/modules/reminders/reminder.service';
import { ReminderRecord } from '../../src/shared/types';

describe('ReminderService reliability', () => {
  it('updates recurrence_rule wall-clock hour and minute when rescheduling a recurring reminder', async () => {
    const existing: ReminderRecord = {
      id: 'rem-rec-1',
      user_id: 'u1',
      title: 'Revise DSA',
      description: null,
      due_at: DateTime.fromISO('2026-12-27T10:00:00+05:30').toJSDate(),
      timezone: 'Asia/Kolkata',
      recurrence_rule: { freq: 'WEEKLY', interval: 1, byWeekday: ['SU'], hour: 10, minute: 0 },
      status: 'pending',
      priority: 'normal',
      advance_minutes: 0,
      source_message_id: null,
      bullmq_job_id: 'old-job',
      advance_job_id: null,
      last_triggered_at: null,
      snoozed_until: null,
      created_at: new Date(),
      updated_at: new Date(),
      completed_at: null,
    };

    const updateSpy = vi.fn().mockImplementation(async (_id, _uid, patch) => ({
      ...existing,
      ...patch,
      recurrence_rule: patch.recurrenceRule ?? existing.recurrence_rule,
    }));
    const scheduleSpy = vi.fn().mockResolvedValue({ dueJobId: 'new-job', advanceJobId: null });

    const service = new ReminderService(
      {
        findByIdForUser: vi.fn().mockResolvedValue(existing),
        update: updateSpy,
        create: vi.fn(),
        findPotentialConflicts: vi.fn().mockResolvedValue([]),
      } as never,
      {
        scheduleReminder: scheduleSpy,
        cancelReminderJobs: vi.fn().mockResolvedValue(undefined),
        reconcilePendingReminders: vi.fn(),
      } as never
    );

    const newDue = DateTime.fromISO('2026-12-27T11:30:00+05:30').toJSDate();
    const updated = await service.updateReminder(existing.id, existing.user_id, { dueAt: newDue });

    expect(updated?.recurrence_rule?.hour).toBe(11);
    expect(updated?.recurrence_rule?.minute).toBe(30);
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
  });

  it('cancels all queued BullMQ jobs and marks reminders cancelled in clearRemindersByScope', async () => {
    const items: ReminderRecord[] = [
      {
        id: 'r1',
        user_id: 'u1',
        title: 'Task 1',
        description: null,
        due_at: new Date(Date.now() + 3600_000),
        timezone: 'Asia/Kolkata',
        recurrence_rule: null,
        status: 'pending',
        priority: 'normal',
        advance_minutes: 0,
        source_message_id: null,
        bullmq_job_id: 'job-1',
        advance_job_id: null,
        last_triggered_at: null,
        snoozed_until: null,
        created_at: new Date(),
        updated_at: new Date(),
        completed_at: null,
      },
      {
        id: 'r2',
        user_id: 'u1',
        title: 'Task 2',
        description: null,
        due_at: new Date(Date.now() + 7200_000),
        timezone: 'Asia/Kolkata',
        recurrence_rule: null,
        status: 'pending',
        priority: 'normal',
        advance_minutes: 0,
        source_message_id: null,
        bullmq_job_id: 'job-2',
        advance_job_id: null,
        last_triggered_at: null,
        snoozed_until: null,
        created_at: new Date(),
        updated_at: new Date(),
        completed_at: null,
      },
    ];

    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const updateSpy = vi.fn().mockImplementation(async (id) => ({ id, status: 'cancelled' }));

    const service = new ReminderService(
      {
        listByScope: vi.fn().mockResolvedValue(items),
        update: updateSpy,
      } as never,
      {
        cancelReminderJobs: cancelSpy,
      } as never
    );

    const count = await service.clearRemindersByScope('u1', 'Asia/Kolkata', 'all');
    expect(count).toBe(2);
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenCalledTimes(2);
  });

  it('repeats nagging reminder at repeat_interval_minutes until safety cap', async () => {
    const base: ReminderRecord = {
      id: 'nag-1',
      user_id: 'u1',
      title: 'Wake up',
      description: null,
      due_at: new Date(),
      timezone: 'Asia/Kolkata',
      recurrence_rule: null,
      status: 'pending',
      priority: 'high',
      advance_minutes: 0,
      source_message_id: null,
      bullmq_job_id: 'job-0',
      advance_job_id: null,
      last_triggered_at: null,
      snoozed_until: null,
      repeat_until_reply: true,
      repeat_interval_minutes: 1,
      ack_keyword: 'good morning',
      nag_attempts: 0,
      max_nag_attempts: 15,
      created_at: new Date(),
      updated_at: new Date(),
      completed_at: null,
    };

    const scheduleSpy = vi.fn().mockResolvedValue({ dueJobId: 'job-1', advanceJobId: null });
    const updateSpy = vi.fn().mockImplementation(async (_id, _uid, patch) => ({
      ...base,
      ...patch,
    }));

    const service = new ReminderService(
      { update: updateSpy } as never,
      { scheduleReminder: scheduleSpy } as never
    );

    await service.handlePostDelivery(base);
    expect(updateSpy).toHaveBeenCalledWith(
      'nag-1',
      'u1',
      expect.objectContaining({ status: 'pending', nagAttempts: 1 })
    );
    expect(scheduleSpy).toHaveBeenCalledTimes(1);

    // At safety cap (14 -> 15), stops scheduling further nags
    scheduleSpy.mockClear();
    updateSpy.mockClear();
    await service.handlePostDelivery({ ...base, nag_attempts: 14, max_nag_attempts: 15 });
    expect(updateSpy).toHaveBeenCalledWith(
      'nag-1',
      'u1',
      expect.objectContaining({ status: 'sent', nagAttempts: 15 })
    );
    expect(scheduleSpy).not.toHaveBeenCalled();
  });
});
