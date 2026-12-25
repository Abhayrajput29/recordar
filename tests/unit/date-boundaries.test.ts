import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { computeNextOccurrence } from '../../src/modules/recurrence/recurrence.service';
import { formatFriendlyDateTime, getDayBoundsUtc } from '../../src/modules/reminders/date-formatter';

describe('Date & Time Boundary Reliability', () => {
  it('handles month boundary (31 Dec -> 1 Jan next year) in Asia/Kolkata', () => {
    const tz = 'Asia/Kolkata';
    const anchor = DateTime.fromObject(
      { year: 2026, month: 12, day: 31, hour: 22, minute: 0 },
      { zone: tz }
    ).toJSDate();
    const after = DateTime.fromObject(
      { year: 2026, month: 12, day: 31, hour: 22, minute: 1 },
      { zone: tz }
    ).toJSDate();

    const next = computeNextOccurrence({ freq: 'DAILY', interval: 1, hour: 22, minute: 0 }, anchor, tz, after);
    const local = DateTime.fromJSDate(next!).setZone(tz);
    expect(local.year).toBe(2027);
    expect(local.month).toBe(1);
    expect(local.day).toBe(1);
    expect(local.hour).toBe(22);
  });

  it('handles leap year 29 Feb recurrence', () => {
    const tz = 'Asia/Kolkata';
    const anchor = DateTime.fromObject(
      { year: 2024, month: 2, day: 29, hour: 9, minute: 0 },
      { zone: tz }
    ).toJSDate();
    const after = DateTime.fromObject(
      { year: 2024, month: 2, day: 29, hour: 10, minute: 0 },
      { zone: tz }
    ).toJSDate();

    const next = computeNextOccurrence({ freq: 'YEARLY', interval: 1, hour: 9, minute: 0 }, anchor, tz, after);
    expect(next).not.toBeNull();
    const local = DateTime.fromJSDate(next!).setZone(tz);
    expect(local.year).toBe(2028);
    expect(local.month).toBe(2);
    expect(local.day).toBe(29);
    expect(local.hour).toBe(9);
  });

  it('preserves wall-clock 9:00 AM across US DST spring-forward in America/New_York', () => {
    const tz = 'America/New_York';
    // Day before DST spring-forward (2026-03-08)
    const anchor = DateTime.fromObject(
      { year: 2026, month: 3, day: 7, hour: 9, minute: 0 },
      { zone: tz }
    ).toJSDate();
    const after = DateTime.fromObject(
      { year: 2026, month: 3, day: 7, hour: 10, minute: 0 },
      { zone: tz }
    ).toJSDate();

    const next = computeNextOccurrence({ freq: 'DAILY', interval: 1, hour: 9, minute: 0 }, anchor, tz, after);
    const local = DateTime.fromJSDate(next!).setZone(tz);
    expect(local.day).toBe(8);
    expect(local.hour).toBe(9);
    expect(local.minute).toBe(0);
    expect(local.offset).toBe(-240); // EDT (UTC-4)
  });

  it('computes accurate day bounds in Asia/Kolkata and handles invalid timezone fallback', () => {
    const now = DateTime.fromISO('2026-12-24T23:30:00+05:30').toJSDate();
    const bounds = getDayBoundsUtc('Asia/Kolkata', 0, now);
    expect(bounds.end.getTime() - bounds.start.getTime()).toBeGreaterThan(23 * 3600 * 1000);

    // Invalid timezone should gracefully fall back without throwing
    const formatted = formatFriendlyDateTime(now, 'Invalid/Zone', 'en', now);
    expect(formatted).toContain('today');
  });
});
