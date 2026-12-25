import { query } from '../../database/client';
import {
  DeliveryMode,
  DeliveryStatus,
  NotificationKind,
  NotificationLogRecord,
  WhatsAppTemplateRecord,
} from '../../shared/types';

export class NotificationLogRepository {
  /**
   * Claims an idempotency slot before attempting WhatsApp delivery.
   * - Inserts a new row if unseen.
   * - Atomically reclaims if a previous attempt FAILED (attempt_count < maxAttempts)
   *   or stayed PENDING past the stale lock window (2 minutes, e.g., worker crash).
   * - Never reclaims SENT, DELIVERED, READ, or SKIPPED notifications.
   */
  async claimIdempotencySlot(params: {
    userId: string;
    reminderId?: string | null;
    kind: NotificationKind;
    idempotencyKey: string;
    deliveryMode: DeliveryMode;
    templateName?: string | null;
    maxAttempts?: number;
  }): Promise<{ claimed: boolean; log: NotificationLogRecord | null }> {
    const maxAttempts = params.maxAttempts ?? 5;
    const inserted = await query<NotificationLogRecord>(
      `INSERT INTO notification_logs (
         user_id, reminder_id, notification_kind, idempotency_key,
         delivery_mode, template_name, delivery_status, attempt_count, last_attempted_at
       )
       VALUES ($1,$2,$3,$4,$5,$6,'pending',1,NOW())
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [
        params.userId,
        params.reminderId ?? null,
        params.kind,
        params.idempotencyKey,
        params.deliveryMode,
        params.templateName ?? null,
      ]
    );

    if (inserted.rows[0]) {
      return { claimed: true, log: inserted.rows[0] };
    }

    // Attempt atomic reclaim for retryable failed rows or crashed stale pending locks
    const reclaimed = await query<NotificationLogRecord>(
      `UPDATE notification_logs
       SET
         delivery_status = 'pending',
         delivery_mode = $2,
         template_name = COALESCE($3, template_name),
         attempt_count = attempt_count + 1,
         last_attempted_at = NOW()
       WHERE idempotency_key = $1
         AND (
           (delivery_status = 'failed' AND attempt_count < $4)
           OR (delivery_status = 'pending' AND updated_at < NOW() - INTERVAL '2 minutes' AND attempt_count < $4)
         )
       RETURNING *`,
      [params.idempotencyKey, params.deliveryMode, params.templateName ?? null, maxAttempts]
    );

    if (reclaimed.rows[0]) {
      return { claimed: true, log: reclaimed.rows[0] };
    }

    const existing = await query<NotificationLogRecord>(
      `SELECT * FROM notification_logs WHERE idempotency_key = $1`,
      [params.idempotencyKey]
    );
    return { claimed: false, log: existing.rows[0] ?? null };
  }

  async markSent(
    logId: string,
    whatsappMessageId: string,
    deliveryMode: DeliveryMode,
    templateName?: string | null
  ): Promise<void> {
    await query(
      `UPDATE notification_logs
       SET
         delivery_status = 'sent',
         whatsapp_message_id = $2,
         delivery_mode = $3,
         template_name = COALESCE($4, template_name),
         sent_at = NOW(),
         last_error = NULL
       WHERE id = $1`,
      [logId, whatsappMessageId, deliveryMode, templateName ?? null]
    );
  }

  async markFailed(logId: string, errorMessage: string): Promise<void> {
    await query(
      `UPDATE notification_logs
       SET
         delivery_status = 'failed',
         last_error = $2,
         attempt_count = attempt_count + 1
       WHERE id = $1`,
      [logId, errorMessage.slice(0, 1000)]
    );
  }

  async markSkipped(logId: string, reason: string): Promise<void> {
    await query(
      `UPDATE notification_logs
       SET delivery_status = 'skipped', last_error = $2
       WHERE id = $1`,
      [logId, reason.slice(0, 1000)]
    );
  }

  async updateStatusByWhatsappMessageId(
    whatsappMessageId: string,
    status: DeliveryStatus,
    errorMessage?: string
  ): Promise<void> {
    await query(
      `UPDATE notification_logs
       SET
         delivery_status = $2,
         last_error = COALESCE($3, last_error)
       WHERE whatsapp_message_id = $1`,
      [whatsappMessageId, status, errorMessage ?? null]
    );
  }

  async getTemplateStatus(
    name: string,
    language: string
  ): Promise<WhatsAppTemplateRecord | null> {
    const res = await query<WhatsAppTemplateRecord>(
      `SELECT * FROM whatsapp_templates WHERE name = $1 AND language = $2`,
      [name, language]
    );
    return res.rows[0] ?? null;
  }

  async upsertTemplate(params: {
    name: string;
    language: string;
    category?: string;
    approvalStatus: WhatsAppTemplateRecord['approval_status'];
    bodyPreview?: string | null;
  }): Promise<WhatsAppTemplateRecord> {
    const res = await query<WhatsAppTemplateRecord>(
      `INSERT INTO whatsapp_templates (name, language, category, approval_status, body_preview)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (name, language) DO UPDATE
       SET
         category = EXCLUDED.category,
         approval_status = EXCLUDED.approval_status,
         body_preview = COALESCE(EXCLUDED.body_preview, whatsapp_templates.body_preview),
         updated_at = NOW()
       RETURNING *`,
      [
        params.name,
        params.language,
        params.category ?? 'UTILITY',
        params.approvalStatus,
        params.bodyPreview ?? null,
      ]
    );
    return res.rows[0];
  }
}
