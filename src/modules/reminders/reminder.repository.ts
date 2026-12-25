import { query } from '../../database/client';
import {
  RecurrenceRule,
  ReminderPriority,
  ReminderRecord,
  ReminderStatus,
} from '../../shared/types';
import { getDayBoundsUtc } from './date-formatter';

export interface CreateReminderInput {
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
}

export interface UpdateReminderInput {
  title?: string;
  description?: string | null;
  dueAt?: Date;
  timezone?: string;
  recurrenceRule?: RecurrenceRule | null;
  status?: ReminderStatus;
  priority?: ReminderPriority;
  advanceMinutes?: number;
  snoozedUntil?: Date | null;
  bullmqJobId?: string | null;
  advanceJobId?: string | null;
  lastTriggeredAt?: Date | null;
  completedAt?: Date | null;
  nagAttempts?: number;
}

export class ReminderRepository {
  async create(input: CreateReminderInput): Promise<ReminderRecord> {
    const res = await query<ReminderRecord>(
      `INSERT INTO reminders (
         user_id, title, description, due_at, timezone, recurrence_rule,
         priority, advance_minutes, source_message_id,
         repeat_until_reply, repeat_interval_minutes, ack_keyword, max_nag_attempts
       )
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        input.userId,
        input.title,
        input.description ?? null,
        input.dueAt,
        input.timezone,
        input.recurrenceRule ? JSON.stringify(input.recurrenceRule) : null,
        input.priority ?? 'normal',
        input.advanceMinutes ?? 0,
        input.sourceMessageId ?? null,
        Boolean(input.repeatUntilReply),
        input.repeatIntervalMinutes ?? null,
        input.ackKeyword ? input.ackKeyword.trim().toLowerCase() : null,
        input.maxNagAttempts ?? 15,
      ]
    );
    return res.rows[0];
  }

  async findActiveNaggingByUser(userId: string): Promise<ReminderRecord[]> {
    const res = await query<ReminderRecord>(
      `SELECT * FROM reminders
       WHERE user_id = $1
         AND status = 'pending'
         AND repeat_until_reply = TRUE
         AND nag_attempts > 0
       ORDER BY last_triggered_at DESC NULLS LAST`,
      [userId]
    );
    return res.rows;
  }

  async findByIdForUser(reminderId: string, userId: string): Promise<ReminderRecord | null> {
    const res = await query<ReminderRecord>(
      `SELECT * FROM reminders WHERE id = $1 AND user_id = $2`,
      [reminderId, userId]
    );
    return res.rows[0] ?? null;
  }

  async findById(reminderId: string): Promise<ReminderRecord | null> {
    const res = await query<ReminderRecord>(`SELECT * FROM reminders WHERE id = $1`, [
      reminderId,
    ]);
    return res.rows[0] ?? null;
  }

  async update(
    reminderId: string,
    userId: string,
    input: UpdateReminderInput
  ): Promise<ReminderRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    const add = (col: string, val: unknown, cast = '') => {
      if (val !== undefined) {
        sets.push(`${col} = $${idx++}${cast}`);
        values.push(val);
      }
    };

    add('title', input.title);
    add('description', input.description);
    add('due_at', input.dueAt);
    add('timezone', input.timezone);
    add(
      'recurrence_rule',
      input.recurrenceRule === undefined
        ? undefined
        : input.recurrenceRule
        ? JSON.stringify(input.recurrenceRule)
        : null,
      '::jsonb'
    );
    add('status', input.status);
    add('priority', input.priority);
    add('advance_minutes', input.advanceMinutes);
    add('snoozed_until', input.snoozedUntil);
    add('bullmq_job_id', input.bullmqJobId);
    add('advance_job_id', input.advanceJobId);
    add('last_triggered_at', input.lastTriggeredAt);
    add('completed_at', input.completedAt);
    add('nag_attempts', input.nagAttempts);

    if (sets.length === 0) {
      return this.findByIdForUser(reminderId, userId);
    }

    values.push(reminderId, userId);
    const res = await query<ReminderRecord>(
      `UPDATE reminders
       SET ${sets.join(', ')}, updated_at = NOW()
       WHERE id = $${idx++} AND user_id = $${idx}
       RETURNING *`,
      values
    );
    return res.rows[0] ?? null;
  }

  async setJobIds(
    reminderId: string,
    bullmqJobId: string | null,
    advanceJobId: string | null
  ): Promise<void> {
    await query(
      `UPDATE reminders
       SET bullmq_job_id = $2, advance_job_id = $3, updated_at = NOW()
       WHERE id = $1`,
      [reminderId, bullmqJobId, advanceJobId]
    );
  }

  async listByScope(
    userId: string,
    timezone: string,
    scope: 'all' | 'today' | 'tomorrow' | 'upcoming' | 'overdue',
    limit = 25
  ): Promise<ReminderRecord[]> {
    if (scope === 'today') {
      const { start, end } = getDayBoundsUtc(timezone, 0);
      const res = await query<ReminderRecord>(
        `SELECT * FROM reminders
         WHERE user_id = $1
           AND status IN ('pending', 'overdue')
           AND due_at BETWEEN $2 AND $3
         ORDER BY due_at ASC
         LIMIT $4`,
        [userId, start, end, limit]
      );
      return res.rows;
    }

    if (scope === 'tomorrow') {
      const { start, end } = getDayBoundsUtc(timezone, 1);
      const res = await query<ReminderRecord>(
        `SELECT * FROM reminders
         WHERE user_id = $1
           AND status = 'pending'
           AND due_at BETWEEN $2 AND $3
         ORDER BY due_at ASC
         LIMIT $4`,
        [userId, start, end, limit]
      );
      return res.rows;
    }

    if (scope === 'overdue') {
      const res = await query<ReminderRecord>(
        `SELECT * FROM reminders
         WHERE user_id = $1
           AND (status = 'overdue' OR (status = 'pending' AND due_at < NOW()))
         ORDER BY due_at ASC
         LIMIT $2`,
        [userId, limit]
      );
      return res.rows;
    }

    if (scope === 'upcoming') {
      const res = await query<ReminderRecord>(
        `SELECT * FROM reminders
         WHERE user_id = $1
           AND status = 'pending'
           AND due_at >= NOW()
         ORDER BY due_at ASC
         LIMIT $2`,
        [userId, limit]
      );
      return res.rows;
    }

    const res = await query<ReminderRecord>(
      `SELECT * FROM reminders
       WHERE user_id = $1
         AND status IN ('pending', 'overdue')
       ORDER BY due_at ASC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows;
  }

  async search(userId: string, searchQuery: string, limit = 15): Promise<ReminderRecord[]> {
    const pattern = `%${searchQuery.trim()}%`;
    const res = await query<ReminderRecord>(
      `SELECT * FROM reminders
       WHERE user_id = $1
         AND status != 'cancelled'
         AND (title ILIKE $2 OR COALESCE(description, '') ILIKE $2)
       ORDER BY due_at ASC
       LIMIT $3`,
      [userId, pattern, limit]
    );
    return res.rows;
  }

  async findPotentialConflicts(
    userId: string,
    dueAt: Date,
    windowMinutes = 30
  ): Promise<ReminderRecord[]> {
    const res = await query<ReminderRecord>(
      `SELECT * FROM reminders
       WHERE user_id = $1
         AND status = 'pending'
         AND ABS(EXTRACT(EPOCH FROM (due_at - $2::timestamptz))) <= ($3 * 60)
       ORDER BY due_at ASC`,
      [userId, dueAt, windowMinutes]
    );
    return res.rows;
  }

  async findAllPendingForRecovery(): Promise<ReminderRecord[]> {
    const res = await query<ReminderRecord>(
      `SELECT * FROM reminders
       WHERE status = 'pending'
         AND due_at > NOW() - INTERVAL '5 minutes'
       ORDER BY due_at ASC`
    );
    return res.rows;
  }
}
