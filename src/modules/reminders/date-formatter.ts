import { DateTime } from 'luxon';
import { SupportedLanguage } from '../../shared/types';

export function formatFriendlyDateTime(
  date: Date,
  timezone: string,
  language: SupportedLanguage = 'en',
  now: Date = new Date()
): string {
  const safeZone = isValidIanaTimezone(timezone) ? timezone : 'Asia/Kolkata';
  const dt = DateTime.fromJSDate(date).setZone(safeZone);
  const nowLocal = DateTime.fromJSDate(now).setZone(safeZone);
  const timeStr = dt.toFormat('h:mm a');

  const dayDiff = Math.round(
    dt.startOf('day').diff(nowLocal.startOf('day'), 'days').days
  );

  if (dayDiff === 0) {
    if (language === 'hi') return `आज ${timeStr}`;
    if (language === 'hinglish') return `aaj ${timeStr}`;
    return `today at ${timeStr}`;
  }
  if (dayDiff === 1) {
    if (language === 'hi') return `कल ${timeStr}`;
    if (language === 'hinglish') return `kal ${timeStr}`;
    return `tomorrow at ${timeStr}`;
  }
  if (dayDiff === -1) {
    if (language === 'hi') return `कल (बीता हुआ) ${timeStr}`;
    return `yesterday at ${timeStr}`;
  }
  if (dayDiff > 1 && dayDiff < 7) {
    return `${dt.toFormat('cccc')} at ${timeStr}`;
  }

  return `${dt.toFormat('dd LLL yyyy')} at ${timeStr}`;
}

export function isValidIanaTimezone(tz: string): boolean {
  try {
    return DateTime.now().setZone(tz).isValid;
  } catch {
    return false;
  }
}

export function getDayBoundsUtc(
  timezone: string,
  dayOffset = 0,
  now: Date = new Date()
): { start: Date; end: Date } {
  const target = DateTime.fromJSDate(now).setZone(timezone).plus({ days: dayOffset });
  return {
    start: target.startOf('day').toJSDate(),
    end: target.endOf('day').toJSDate(),
  };
}
