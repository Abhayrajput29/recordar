import { DateTime } from 'luxon';
import { Frequency, RRule, Weekday } from 'rrule';
import { RecurrenceRule, SupportedLanguage } from '../../shared/types';

const WEEKDAY_MAP: Record<string, Weekday> = {
  MO: RRule.MO,
  TU: RRule.TU,
  WE: RRule.WE,
  TH: RRule.TH,
  FR: RRule.FR,
  SA: RRule.SA,
  SU: RRule.SU,
};

const FREQ_MAP: Record<RecurrenceRule['freq'], Frequency> = {
  DAILY: RRule.DAILY,
  WEEKLY: RRule.WEEKLY,
  MONTHLY: RRule.MONTHLY,
  YEARLY: RRule.YEARLY,
};

/**
 * Computes the next occurrence strictly after `afterDate`, preserving wall-clock time
 * in the reminder's configured timezone (handles DST transitions properly).
 */
export function computeNextOccurrence(
  rule: RecurrenceRule,
  anchorDueAt: Date,
  timezone: string,
  afterDate: Date = new Date()
): Date | null {
  const anchorLocal = DateTime.fromJSDate(anchorDueAt).setZone(timezone);
  const afterLocal = DateTime.fromJSDate(afterDate).setZone(timezone);

  const hour = rule.hour ?? anchorLocal.hour;
  const minute = rule.minute ?? anchorLocal.minute;

  // RRule operates in UTC floating wall-clock space; we convert local components
  // into a fake-UTC Date so DST shifts never drift the user's wall-clock hour.
  const dtstartFakeUtc = new Date(
    Date.UTC(
      anchorLocal.year,
      anchorLocal.month - 1,
      anchorLocal.day,
      hour,
      minute,
      0
    )
  );

  const afterFakeUtc = new Date(
    Date.UTC(
      afterLocal.year,
      afterLocal.month - 1,
      afterLocal.day,
      afterLocal.hour,
      afterLocal.minute,
      afterLocal.second
    )
  );

  const untilFakeUtc = rule.until
    ? (() => {
        const u = DateTime.fromISO(rule.until).setZone(timezone);
        return u.isValid
          ? new Date(Date.UTC(u.year, u.month - 1, u.day, u.hour, u.minute, u.second))
          : undefined;
      })()
    : undefined;

  const rrule = new RRule({
    freq: FREQ_MAP[rule.freq],
    interval: rule.interval || 1,
    dtstart: dtstartFakeUtc,
    byweekday: rule.byWeekday?.length
      ? rule.byWeekday.map((d) => WEEKDAY_MAP[d]).filter(Boolean)
      : undefined,
    bymonthday: rule.byMonthDay?.length ? rule.byMonthDay : undefined,
    until: untilFakeUtc,
    count: rule.count ?? undefined,
  });

  const nextFakeUtc = rrule.after(afterFakeUtc, false);
  if (!nextFakeUtc) {
    return null;
  }

  const nextLocal = DateTime.fromObject(
    {
      year: nextFakeUtc.getUTCFullYear(),
      month: nextFakeUtc.getUTCMonth() + 1,
      day: nextFakeUtc.getUTCDate(),
      hour: nextFakeUtc.getUTCHours(),
      minute: nextFakeUtc.getUTCMinutes(),
      second: 0,
      millisecond: 0,
    },
    { zone: timezone }
  );

  if (!nextLocal.isValid) {
    return null;
  }

  return nextLocal.toJSDate();
}

export function formatRecurrenceSummary(
  rule: RecurrenceRule,
  language: SupportedLanguage = 'en'
): string {
  const interval = rule.interval || 1;
  const days = rule.byWeekday?.join(', ');

  if (language === 'hi') {
    if (rule.freq === 'DAILY') return interval === 1 ? 'हर दिन' : `हर ${interval} दिन`;
    if (rule.freq === 'WEEKLY') {
      if (days) return `हर सप्ताह (${days})`;
      return interval === 1 ? 'हर सप्ताह' : `हर ${interval} सप्ताह`;
    }
    if (rule.freq === 'MONTHLY') {
      if (rule.byMonthDay?.length) return `हर महीने की ${rule.byMonthDay.join(', ')} तारीख`;
      return interval === 1 ? 'हर महीने' : `हर ${interval} महीने`;
    }
    return interval === 1 ? 'हर साल' : `हर ${interval} साल`;
  }

  if (language === 'hinglish') {
    if (rule.freq === 'DAILY') return interval === 1 ? 'roz' : `har ${interval} din`;
    if (rule.freq === 'WEEKLY') {
      if (days) return `har week (${days})`;
      return interval === 1 ? 'har week' : `har ${interval} weeks`;
    }
    if (rule.freq === 'MONTHLY') {
      if (rule.byMonthDay?.length) return `har mahine ki ${rule.byMonthDay.join(', ')} tareekh`;
      return interval === 1 ? 'har mahine' : `har ${interval} months`;
    }
    return interval === 1 ? 'har saal' : `har ${interval} years`;
  }

  if (rule.freq === 'DAILY') return interval === 1 ? 'every day' : `every ${interval} days`;
  if (rule.freq === 'WEEKLY') {
    if (days) return `every ${days}`;
    return interval === 1 ? 'every week' : `every ${interval} weeks`;
  }
  if (rule.freq === 'MONTHLY') {
    if (rule.byMonthDay?.length) return `monthly on day ${rule.byMonthDay.join(', ')}`;
    return interval === 1 ? 'every month' : `every ${interval} months`;
  }
  return interval === 1 ? 'every year' : `every ${interval} years`;
}
