import { loadConfig } from '../../config/env';
import { logger } from '../../config/logger';
import { ReminderRecord, UserRecord } from '../../shared/types';
import { buildNotificationIdempotencyKey } from '../../utils/idempotency';
import { WhatsAppClient } from '../whatsapp/whatsapp.client';
import { evaluateCustomerServiceWindow } from '../whatsapp/window-policy';
import { NotificationLogRepository } from '../notifications/notification-log.repository';
import { formatFriendlyDateTime } from '../reminders/date-formatter';
import { MessageRepository } from '../messaging/message.repository';

export interface DeliveryOutcome {
  status: 'sent' | 'skipped' | 'duplicate' | 'failed';
  mode?: 'freeform' | 'template';
  whatsappMessageId?: string;
  reason?: string;
}

export class NotificationService {
  constructor(
    private readonly whatsapp: WhatsAppClient,
    private readonly notificationLogs: NotificationLogRepository,
    private readonly messageRepo: MessageRepository
  ) {}

  /**
   * Sends a reminder notification strictly following Meta's 24-hour customer service window:
   * - Window open: sends a rich free-form message with quick Snooze/Done buttons.
   * - Window closed: uses an approved Meta utility template, or safely skips & logs if
   *   the template is not yet approved.
   */
  async deliverReminder(params: {
    user: UserRecord;
    reminder: ReminderRecord;
    kind: 'due' | 'advance';
    scheduledForIso: string;
  }): Promise<DeliveryOutcome> {
    const config = loadConfig();
    const { user, reminder, kind, scheduledForIso } = params;

    const idempotencyKey = buildNotificationIdempotencyKey({
      userId: user.id,
      reminderId: reminder.id,
      kind,
      scheduledForIso,
    });

    const windowStatus = evaluateCustomerServiceWindow(user.last_inbound_at);
    const mode = windowStatus.recommendedMode;
    const templateName = mode === 'template' ? config.WHATSAPP_REMINDER_TEMPLATE_NAME : null;

    const { claimed, log } = await this.notificationLogs.claimIdempotencySlot({
      userId: user.id,
      reminderId: reminder.id,
      kind,
      idempotencyKey,
      deliveryMode: mode,
      templateName,
    });

    if (!claimed || !log) {
      logger.info(
        { idempotencyKey, reminderId: reminder.id },
        'Duplicate reminder notification prevented by idempotency key'
      );
      return { status: 'duplicate', reason: 'Already claimed or sent' };
    }

    const timeLabel = formatFriendlyDateTime(
      new Date(reminder.due_at),
      reminder.timezone,
      user.preferred_language
    );

    try {
      if (mode === 'freeform') {
        const nagHint = reminder.repeat_until_reply
          ? `\n(Reply "${reminder.ack_keyword || 'done'}" to stop • Alert ${(reminder.nag_attempts ?? 0) + 1}/${reminder.max_nag_attempts ?? 15})`
          : '';
        const body =
          kind === 'advance'
            ? `Heads up (${reminder.advance_minutes} min left): ${reminder.title} — ${timeLabel}`
            : `Reminder: ${reminder.title}${reminder.description ? `\n${reminder.description}` : ''}${nagHint}`;

        const res =
          kind === 'due'
            ? await this.whatsapp.sendInteractiveButtons(user.whatsapp_user_id, body, [
                { id: `done:${reminder.id}`, title: 'Mark Done' },
                { id: `snooze15:${reminder.id}`, title: 'Snooze 15m' },
                { id: `snooze60:${reminder.id}`, title: 'Snooze 1h' },
              ])
            : await this.whatsapp.sendText(user.whatsapp_user_id, body);

        await this.notificationLogs.markSent(log.id, res.messageId, 'freeform');
        await this.messageRepo.insertIdempotent({
          userId: user.id,
          whatsappMessageId: res.messageId,
          direction: 'outbound',
          messageType: kind === 'due' ? 'interactive' : 'text',
          originalContent: body,
          processingStatus: 'processed',
        });

        return { status: 'sent', mode: 'freeform', whatsappMessageId: res.messageId };
      }

      // Outside 24-hour customer service window -> FAIL CLOSED unless template is explicitly APPROVED
      const templateRecord = await this.notificationLogs.getTemplateStatus(
        config.WHATSAPP_REMINDER_TEMPLATE_NAME,
        config.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE
      );

      if (!templateRecord || templateRecord.approval_status !== 'APPROVED') {
        const reason = templateRecord
          ? `Outside 24h window and template '${config.WHATSAPP_REMINDER_TEMPLATE_NAME}' status is ${templateRecord.approval_status}.`
          : `Outside 24h window and template '${config.WHATSAPP_REMINDER_TEMPLATE_NAME}' is not registered/approved.`;
        await this.notificationLogs.markSkipped(log.id, reason);
        logger.warn({ userId: user.id, reminderId: reminder.id, reason }, 'Reminder skipped for Meta compliance');
        return { status: 'skipped', mode: 'template', reason };
      }

      const res = await this.whatsapp.sendTemplate(
        user.whatsapp_user_id,
        config.WHATSAPP_REMINDER_TEMPLATE_NAME,
        config.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE,
        [reminder.title, timeLabel]
      );

      await this.notificationLogs.markSent(
        log.id,
        res.messageId,
        'template',
        config.WHATSAPP_REMINDER_TEMPLATE_NAME
      );
      return { status: 'sent', mode: 'template', whatsappMessageId: res.messageId };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await this.notificationLogs.markFailed(log.id, errorMsg);
      throw err;
    }
  }

  async sendReply(
    user: UserRecord,
    text: string,
    options?: { replyToMessageId?: string }
  ): Promise<string | null> {
    const res = await this.whatsapp.sendText(user.whatsapp_user_id, text, options);
    await this.messageRepo.insertIdempotent({
      userId: user.id,
      whatsappMessageId: res.messageId,
      direction: 'outbound',
      messageType: 'text',
      originalContent: text,
      replyToWhatsappId: options?.replyToMessageId ?? null,
      processingStatus: 'processed',
    });
    return res.messageId;
  }

  async deliverSummary(params: {
    user: UserRecord;
    kind: 'daily_summary' | 'weekly_summary';
    bodyText: string;
    periodKey: string;
  }): Promise<DeliveryOutcome> {
    const config = loadConfig();
    const idempotencyKey = buildNotificationIdempotencyKey({
      userId: params.user.id,
      kind: params.kind,
      scheduledForIso: params.periodKey,
    });

    const windowStatus = evaluateCustomerServiceWindow(params.user.last_inbound_at);
    const { claimed, log } = await this.notificationLogs.claimIdempotencySlot({
      userId: params.user.id,
      kind: params.kind,
      idempotencyKey,
      deliveryMode: windowStatus.recommendedMode,
      templateName: windowStatus.isOpen ? null : config.WHATSAPP_SUMMARY_TEMPLATE_NAME,
    });

    if (!claimed || !log) {
      return { status: 'duplicate' };
    }

    try {
      if (windowStatus.isOpen) {
        const res = await this.whatsapp.sendText(params.user.whatsapp_user_id, params.bodyText);
        await this.notificationLogs.markSent(log.id, res.messageId, 'freeform');
        return { status: 'sent', mode: 'freeform', whatsappMessageId: res.messageId };
      }

      const templateRecord = await this.notificationLogs.getTemplateStatus(
        config.WHATSAPP_SUMMARY_TEMPLATE_NAME,
        config.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE
      );
      if (!templateRecord || templateRecord.approval_status !== 'APPROVED') {
        const reason = templateRecord
          ? `Summary skipped: outside 24h window and template '${config.WHATSAPP_SUMMARY_TEMPLATE_NAME}' is ${templateRecord.approval_status}.`
          : `Summary skipped: outside 24h window and template '${config.WHATSAPP_SUMMARY_TEMPLATE_NAME}' is not registered/approved.`;
        await this.notificationLogs.markSkipped(log.id, reason);
        return { status: 'skipped', mode: 'template', reason };
      }

      const res = await this.whatsapp.sendTemplate(
        params.user.whatsapp_user_id,
        config.WHATSAPP_SUMMARY_TEMPLATE_NAME,
        config.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE,
        [params.bodyText.slice(0, 900)]
      );
      await this.notificationLogs.markSent(
        log.id,
        res.messageId,
        'template',
        config.WHATSAPP_SUMMARY_TEMPLATE_NAME
      );
      return { status: 'sent', mode: 'template', whatsappMessageId: res.messageId };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await this.notificationLogs.markFailed(log.id, errorMsg);
      throw err;
    }
  }
}
