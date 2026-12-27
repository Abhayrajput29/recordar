import { query } from '../../database/client';
import {
  MessageDirection,
  MessageProcessingStatus,
  MessageRecord,
} from '../../shared/types';

export interface CreateMessageInput {
  userId: string;
  whatsappMessageId: string;
  direction: MessageDirection;
  messageType: string;
  originalContent?: string | null;
  transcription?: string | null;
  extractedText?: string | null;
  isForwarded?: boolean;
  replyToWhatsappId?: string | null;
  mediaId?: string | null;
  mediaMimeType?: string | null;
  processingStatus?: MessageProcessingStatus;
}

export class MessageRepository {
  /**
   * Idempotently inserts an inbound or outbound message.
   * Returns `{ record, inserted: false }` if the `whatsapp_message_id` already exists.
   */
  async insertIdempotent(
    input: CreateMessageInput
  ): Promise<{ record: MessageRecord; inserted: boolean }> {
    const res = await query<MessageRecord>(
      `INSERT INTO messages (
         user_id, whatsapp_message_id, direction, message_type,
         original_content, transcription, extracted_text,
         is_forwarded, reply_to_whatsapp_id, media_id, media_mime_type,
         processing_status
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (whatsapp_message_id) DO NOTHING
       RETURNING *`,
      [
        input.userId,
        input.whatsappMessageId,
        input.direction,
        input.messageType,
        input.originalContent ?? null,
        input.transcription ?? null,
        input.extractedText ?? null,
        input.isForwarded ?? false,
        input.replyToWhatsappId ?? null,
        input.mediaId ?? null,
        input.mediaMimeType ?? null,
        input.processingStatus ?? 'received',
      ]
    );

    if (res.rows[0]) {
      return { record: res.rows[0], inserted: true };
    }

    const existing = await query<MessageRecord>(
      `SELECT * FROM messages WHERE whatsapp_message_id = $1`,
      [input.whatsappMessageId]
    );
    return { record: existing.rows[0], inserted: false };
  }

  async updateProcessingStatus(
    messageId: string,
    status: MessageProcessingStatus,
    extra?: { transcription?: string; extractedText?: string; error?: string }
  ): Promise<void> {
    await query(
      `UPDATE messages
       SET
         processing_status = $2,
         processing_started_at = CASE WHEN $2 = 'processing' THEN NOW() ELSE processing_started_at END,
         processing_attempts = CASE WHEN $2 = 'processing' THEN processing_attempts + 1 ELSE processing_attempts END,
         transcription = COALESCE($3, transcription),
         extracted_text = COALESCE($4, extracted_text),
         processing_error = $5
       WHERE id = $1`,
      [
        messageId,
        status,
        extra?.transcription ?? null,
        extra?.extractedText ?? null,
        extra?.error ?? null,
      ]
    );
  }

  /**
   * Finds messages left in 'processing' longer than `staleMinutes` (e.g. after a worker crash).
   */
  async findStuckProcessingMessages(
    staleMinutes = 5,
    maxAttempts = 3
  ): Promise<MessageRecord[]> {
    const res = await query<MessageRecord>(
      `SELECT * FROM messages
       WHERE processing_status = 'processing'
         AND processing_started_at < NOW() - ($1 || ' minutes')::interval
         AND processing_attempts < $2
       ORDER BY processing_started_at ASC
       LIMIT 100`,
      [staleMinutes, maxAttempts]
    );
    return res.rows;
  }

  async markStuckAsFailed(messageId: string, reason: string): Promise<void> {
    await query(
      `UPDATE messages
       SET processing_status = 'failed', processing_error = $2
       WHERE id = $1 AND processing_status = 'processing'`,
      [messageId, reason]
    );
  }

  async findRecentByUser(userId: string, limit = 10): Promise<MessageRecord[]> {
    const res = await query<MessageRecord>(
      `SELECT * FROM messages
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows.reverse();
  }

  async findByWhatsappMessageId(waId: string): Promise<MessageRecord | null> {
    const res = await query<MessageRecord>(
      `SELECT * FROM messages WHERE whatsapp_message_id = $1`,
      [waId]
    );
    return res.rows[0] ?? null;
  }

  /**
   * Returns the most recent inbound document/image with a Meta media_id (within 60 minutes)
   * so follow-up messages like "Save it as a resume" can grab the exact original file.
   */
  async findLatestInboundMedia(userId: string): Promise<MessageRecord | null> {
    const res = await query<MessageRecord>(
      `SELECT * FROM messages
       WHERE user_id = $1
         AND direction = 'inbound'
         AND message_type IN ('document', 'image')
         AND media_id IS NOT NULL
         AND created_at > NOW() - INTERVAL '60 minutes'
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId]
    );
    return res.rows[0] ?? null;
  }
}
