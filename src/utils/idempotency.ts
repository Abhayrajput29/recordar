import { NotificationKind } from '../shared/types';
import { sha256Hex } from './sanitization';

export function buildNotificationIdempotencyKey(params: {
  userId: string;
  reminderId?: string | null;
  kind: NotificationKind;
  scheduledForIso: string;
}): string {
  const base = [
    params.userId,
    params.reminderId ?? 'none',
    params.kind,
    params.scheduledForIso,
  ].join(':');
  return `notif:${sha256Hex(base).slice(0, 32)}`;
}

export function buildReminderJobId(reminderId: string, dueAtMs: number): string {
  return `rem_${reminderId}_${dueAtMs}`;
}

export function buildAdvanceJobId(reminderId: string, triggerAtMs: number): string {
  return `adv_${reminderId}_${triggerAtMs}`;
}
