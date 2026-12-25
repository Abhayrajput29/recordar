import { z } from 'zod';
import { normalizePhoneId } from '../../utils/sanitization';
import {
  NormalizedIncomingMessage,
  NormalizedStatusEvent,
  ParsedWebhookPayload,
} from '../whatsapp/whatsapp.types';

const metaMessageSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  timestamp: z.string().min(1),
  type: z.string().min(1),
  text: z.object({ body: z.string() }).optional(),
  audio: z
    .object({
      id: z.string(),
      mime_type: z.string().optional(),
      voice: z.boolean().optional(),
    })
    .optional(),
  image: z
    .object({
      id: z.string(),
      mime_type: z.string().optional(),
      caption: z.string().optional(),
    })
    .optional(),
  document: z
    .object({
      id: z.string(),
      mime_type: z.string().optional(),
      filename: z.string().optional(),
      caption: z.string().optional(),
    })
    .optional(),
  interactive: z
    .object({
      type: z.string(),
      button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
    })
    .optional(),
  button: z.object({ payload: z.string(), text: z.string() }).optional(),
  context: z
    .object({
      from: z.string().optional(),
      id: z.string().optional(),
      forwarded: z.boolean().optional(),
      frequently_forwarded: z.boolean().optional(),
    })
    .optional(),
});

const metaStatusSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  timestamp: z.string().min(1),
  recipient_id: z.string().min(1),
  errors: z
    .array(
      z.object({
        code: z.number().optional(),
        title: z.string().optional(),
        message: z.string().optional(),
      })
    )
    .optional(),
});

const metaWebhookSchema = z.object({
  object: z.string(),
  entry: z
    .array(
      z.object({
        id: z.string().optional(),
        changes: z
          .array(
            z.object({
              field: z.string().optional(),
              value: z
                .object({
                  messaging_product: z.string().optional(),
                  contacts: z
                    .array(
                      z.object({
                        wa_id: z.string(),
                        profile: z.object({ name: z.string().optional() }).optional(),
                      })
                    )
                    .optional(),
                  messages: z.array(metaMessageSchema).optional(),
                  statuses: z.array(metaStatusSchema).optional(),
                })
                .optional(),
            })
          )
          .optional(),
      })
    )
    .optional(),
});

export function parseMetaWebhookPayload(rawPayload: unknown): ParsedWebhookPayload {
  const parsed = metaWebhookSchema.safeParse(rawPayload);
  if (!parsed.success || parsed.data.object !== 'whatsapp_business_account') {
    throw new Error('Invalid Meta WhatsApp webhook payload');
  }

  const messages: NormalizedIncomingMessage[] = [];
  const statuses: NormalizedStatusEvent[] = [];

  for (const entry of parsed.data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) continue;

      const contactNames = new Map<string, string>();
      for (const contact of value.contacts ?? []) {
        if (contact.profile?.name) {
          contactNames.set(normalizePhoneId(contact.wa_id), contact.profile.name);
        }
      }

      for (const msg of value.messages ?? []) {
        const from = normalizePhoneId(msg.from);
        const tsSeconds = Number.parseInt(msg.timestamp, 10);
        const timestamp = Number.isFinite(tsSeconds)
          ? new Date(tsSeconds * 1000)
          : new Date();

        let normalizedType: NormalizedIncomingMessage['type'] = 'unsupported';
        let text: string | null = null;
        let caption: string | null = null;
        let mediaId: string | null = null;
        let mediaMimeType: string | null = null;
        let mediaFilename: string | null = null;
        let interactiveReplyId: string | null = null;
        let interactiveReplyTitle: string | null = null;

        switch (msg.type) {
          case 'text':
            normalizedType = 'text';
            text = msg.text?.body ?? null;
            break;
          case 'audio':
            normalizedType = 'audio';
            mediaId = msg.audio?.id ?? null;
            mediaMimeType = msg.audio?.mime_type ?? null;
            break;
          case 'image':
            normalizedType = 'image';
            mediaId = msg.image?.id ?? null;
            mediaMimeType = msg.image?.mime_type ?? null;
            caption = msg.image?.caption ?? null;
            break;
          case 'document':
            normalizedType = 'document';
            mediaId = msg.document?.id ?? null;
            mediaMimeType = msg.document?.mime_type ?? null;
            mediaFilename = msg.document?.filename ?? null;
            caption = msg.document?.caption ?? null;
            break;
          case 'interactive':
            normalizedType = 'interactive';
            if (msg.interactive?.button_reply) {
              interactiveReplyId = msg.interactive.button_reply.id;
              interactiveReplyTitle = msg.interactive.button_reply.title;
              text = msg.interactive.button_reply.title;
            } else if (msg.interactive?.list_reply) {
              interactiveReplyId = msg.interactive.list_reply.id;
              interactiveReplyTitle = msg.interactive.list_reply.title;
              text = msg.interactive.list_reply.title;
            }
            break;
          case 'button':
            normalizedType = 'button';
            interactiveReplyId = msg.button?.payload ?? null;
            interactiveReplyTitle = msg.button?.text ?? null;
            text = msg.button?.text ?? null;
            break;
          default:
            normalizedType = 'unsupported';
        }

        messages.push({
          whatsappMessageId: msg.id,
          from,
          profileName: contactNames.get(from) ?? null,
          timestamp,
          type: normalizedType,
          text,
          caption,
          mediaId,
          mediaMimeType,
          mediaFilename,
          isForwarded: Boolean(msg.context?.forwarded || msg.context?.frequently_forwarded),
          isFrequentlyForwarded: Boolean(msg.context?.frequently_forwarded),
          replyToWhatsappMessageId: msg.context?.id ?? null,
          interactiveReplyId,
          interactiveReplyTitle,
        });
      }

      for (const st of value.statuses ?? []) {
        const tsSeconds = Number.parseInt(st.timestamp, 10);
        const firstErr = st.errors?.[0];
        statuses.push({
          whatsappMessageId: st.id,
          status: st.status,
          recipientId: normalizePhoneId(st.recipient_id),
          timestamp: Number.isFinite(tsSeconds) ? new Date(tsSeconds * 1000) : new Date(),
          errorCode: firstErr?.code,
          errorMessage: firstErr?.message ?? firstErr?.title,
        });
      }
    }
  }

  return { messages, statuses };
}
