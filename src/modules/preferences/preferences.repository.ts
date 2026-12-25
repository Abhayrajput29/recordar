import { query } from '../../database/client';
import { SupportedLanguage, UserPreferencesRecord } from '../../shared/types';
import { isValidIanaTimezone } from '../reminders/date-formatter';
import { ValidationError } from '../../shared/errors';

export interface PreferencesUpdateInput {
  preferred_language?: SupportedLanguage | null;
  timezone?: string | null;
  daily_summary_enabled?: boolean | null;
  daily_summary_time?: string | null;
  weekly_summary_enabled?: boolean | null;
  weekly_summary_day?: number | null;
  weekly_summary_time?: string | null;
  proactive_suggestions_enabled?: boolean | null;
  default_reminder_advance_minutes?: number | null;
  morning_hour?: number | null;
  afternoon_hour?: number | null;
  evening_hour?: number | null;
  night_hour?: number | null;
}

const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export class PreferencesRepository {
  async getByUserId(userId: string): Promise<UserPreferencesRecord | null> {
    const res = await query<UserPreferencesRecord>(
      `SELECT * FROM user_preferences WHERE user_id = $1`,
      [userId]
    );
    return res.rows[0] ?? null;
  }

  async getOrCreate(
    userId: string,
    defaults: { timezone: string; preferredLanguage: SupportedLanguage }
  ): Promise<UserPreferencesRecord> {
    const existing = await this.getByUserId(userId);
    if (existing) return existing;

    const res = await query<UserPreferencesRecord>(
      `INSERT INTO user_preferences (user_id, timezone, preferred_language)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET updated_at = user_preferences.updated_at
       RETURNING *`,
      [userId, defaults.timezone, defaults.preferredLanguage]
    );
    return res.rows[0];
  }

  async update(
    userId: string,
    input: PreferencesUpdateInput
  ): Promise<UserPreferencesRecord> {
    if (input.timezone && !isValidIanaTimezone(input.timezone)) {
      throw new ValidationError(`Invalid IANA timezone: ${input.timezone}`);
    }
    if (input.daily_summary_time && !HH_MM_REGEX.test(input.daily_summary_time)) {
      throw new ValidationError(`Invalid daily_summary_time format (expected HH:mm)`);
    }
    if (input.weekly_summary_time && !HH_MM_REGEX.test(input.weekly_summary_time)) {
      throw new ValidationError(`Invalid weekly_summary_time format (expected HH:mm)`);
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    const assign = (col: string, val: unknown) => {
      if (val !== undefined && val !== null) {
        sets.push(`${col} = $${idx++}`);
        values.push(val);
      }
    };

    assign('preferred_language', input.preferred_language);
    assign('timezone', input.timezone);
    assign('daily_summary_enabled', input.daily_summary_enabled);
    assign('daily_summary_time', input.daily_summary_time);
    assign('weekly_summary_enabled', input.weekly_summary_enabled);
    assign('weekly_summary_day', input.weekly_summary_day);
    assign('weekly_summary_time', input.weekly_summary_time);
    assign('proactive_suggestions_enabled', input.proactive_suggestions_enabled);
    assign('default_reminder_advance_minutes', input.default_reminder_advance_minutes);
    assign('morning_hour', input.morning_hour);
    assign('afternoon_hour', input.afternoon_hour);
    assign('evening_hour', input.evening_hour);
    assign('night_hour', input.night_hour);

    if (sets.length === 0) {
      const current = await this.getByUserId(userId);
      if (!current) {
        throw new Error('User preferences record not found');
      }
      return current;
    }

    values.push(userId);
    const res = await query<UserPreferencesRecord>(
      `UPDATE user_preferences
       SET ${sets.join(', ')}, updated_at = NOW()
       WHERE user_id = $${idx}
       RETURNING *`,
      values
    );

    // Keep users table timezone & language in sync
    if (input.timezone || input.preferred_language) {
      const userSets: string[] = [];
      const userVals: unknown[] = [];
      let uIdx = 1;
      if (input.timezone) {
        userSets.push(`timezone = $${uIdx++}`);
        userVals.push(input.timezone);
      }
      if (input.preferred_language) {
        userSets.push(`preferred_language = $${uIdx++}`);
        userVals.push(input.preferred_language);
      }
      userVals.push(userId);
      await query(
        `UPDATE users SET ${userSets.join(', ')}, updated_at = NOW() WHERE id = $${uIdx}`,
        userVals
      );
    }

    return res.rows[0];
  }

  async listUsersWithDailySummary(): Promise<
    Array<{ user_id: string; timezone: string; daily_summary_time: string; preferred_language: SupportedLanguage }>
  > {
    const res = await query<{
      user_id: string;
      timezone: string;
      daily_summary_time: string;
      preferred_language: SupportedLanguage;
    }>(
      `SELECT user_id, timezone, daily_summary_time, preferred_language
       FROM user_preferences
       WHERE daily_summary_enabled = TRUE`
    );
    return res.rows;
  }

  async listUsersWithWeeklySummary(): Promise<
    Array<{
      user_id: string;
      timezone: string;
      weekly_summary_day: number;
      weekly_summary_time: string;
      preferred_language: SupportedLanguage;
    }>
  > {
    const res = await query<{
      user_id: string;
      timezone: string;
      weekly_summary_day: number;
      weekly_summary_time: string;
      preferred_language: SupportedLanguage;
    }>(
      `SELECT user_id, timezone, weekly_summary_day, weekly_summary_time, preferred_language
       FROM user_preferences
       WHERE weekly_summary_enabled = TRUE`
    );
    return res.rows;
  }
}
