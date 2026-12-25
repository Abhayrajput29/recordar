import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import {
  computeNextOccurrence,
  formatRecurrenceSummary,
} from '../../src/modules/recurrence/recurrence.service';

describe('recurrence.service', () => {
  it('schedules next weekly Sunday at 10:00 AM IST', () => {
    const tz = 'Asia/Kolkata';
    const anchor = DateTime.fromObject(
      { year: 2026, month: 12, day: 20, hour: 10, minute: 0 },
      { zone: tz }
    ).toJSDate();
    const after = DateTime.fromObject(
      { year: 2026, month: 12, day: 24, hour: 15, minute: 0 },
      { zone: tz }
    ).toJSDate();

    const next = computeNextOccurrence(
      { freq: 'WEEKLY', interval: 1, byWeekday: ['SU'], hour: 10, minute: 0 },
      anchor,
      tz,
      after
    );

    expect(next).not.toBeNull();
    const localNext = DateTime.fromJSDate(next!).setZone(tz);
    expect(localNext.weekday).toBe(7); // Sunday
    expect(localNext.day).toBe(27);
    expect(localNext.hour).toBe(10);
    expect(localNext.minute).toBe(0);
  });

  it('schedules monthly recurrence on the 5th preserving wall-clock time', () => {
    const tz = 'Asia/Kolkata';
    const anchor = DateTime.fromObject(
      { year: 2026, month: 12, day: 5, hour: 9, minute: 30 },
      { zone: tz }
    ).toJSDate();
    const after = DateTime.fromObject(
      { year: 2026, month: 12, day: 24, hour: 12, minute: 0 },
      { zone: tz }
    ).toJSDate();

    const next = computeNextOccurrence(
      { freq: 'MONTHLY', interval: 1, byMonthDay: [5], hour: 9, minute: 30 },
      anchor,
      tz,
      after
    );

    const localNext = DateTime.fromJSDate(next!).setZone(tz);
    expect(localNext.month).toBe(1);
    expect(localNext.day).toBe(5);
    expect(localNext.hour).toBe(9);
    expect(localNext.minute).toBe(30);
  });

  it('formats recurrence summaries in English, Hindi, and Hinglish', () => {
    const rule = { freq: 'MONTHLY' as const, interval: 1, byMonthDay: [5] };
    expect(formatRecurrenceSummary(rule, 'en')).toContain('day 5');
    expect(formatRecurrenceSummary(rule, 'hinglish')).toContain('5 tareekh');
    expect(formatRecurrenceSummary(rule, 'hi')).toContain('5 तारीख');
  });
});
