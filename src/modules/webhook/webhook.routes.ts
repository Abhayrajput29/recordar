import { FastifyInstance } from 'fastify';
import { loadConfig } from '../../config/env';
import { logger } from '../../config/logger';
import { timingSafeEqualSecret } from '../../utils/sanitization';
import { verifyMetaWebhookSignature } from './webhook.signature';
import { parseMetaWebhookPayload } from './webhook.parser';
import { UserRepository } from '../users/user.repository';
import { MessageRepository } from '../messaging/message.repository';
import { NotificationLogRepository } from '../notifications/notification-log.repository';
import { getIncomingMessagesQueue } from '../scheduler/queues';

export interface WebhookRouteDeps {
  userRepo: UserRepository;
  messageRepo: MessageRepository;
  notificationLogs: NotificationLogRepository;
}

export async function registerWebhookRoutes(
  app: FastifyInstance,
  deps: WebhookRouteDeps
): Promise<void> {
  const config = loadConfig();

  // 1. Meta Webhook Verification (GET)
  app.get('/webhooks/whatsapp', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];

    if (!config.WHATSAPP_VERIFY_TOKEN) {
      logger.error('WHATSAPP_VERIFY_TOKEN is not configured');
      return reply.code(503).send('Webhook verify token not configured');
    }

    if (
      mode === 'subscribe' &&
      typeof token === 'string' &&
      timingSafeEqualSecret(token, config.WHATSAPP_VERIFY_TOKEN) &&
      challenge
    ) {
      logger.info('WhatsApp webhook verified successfully');
      return reply.code(200).type('text/plain').send(challenge);
    }

    logger.warn({ mode }, 'WhatsApp webhook verification failed');
    return reply.code(403).send('Forbidden');
  });

  // 2. Fast Webhook Event Ingestion (POST)
  // Verify -> Validate -> Deduplicate -> Persist -> Enqueue -> 200 OK
  app.post(
    '/webhooks/whatsapp',
    {
      config: { rawBody: true },
    },
    async (request, reply) => {
      const signature = request.headers['x-hub-signature-256'] as string | undefined;
      const rawBody = (request as { rawBody?: Buffer | string }).rawBody;

      // Enforce HMAC-SHA256 signature verification whenever WHATSAPP_APP_SECRET is set
      // (and always enforce in production!)
      if (config.WHATSAPP_APP_SECRET || config.NODE_ENV === 'production') {
        const isValid = verifyMetaWebhookSignature({
          rawBody: rawBody ?? JSON.stringify(request.body ?? {}),
          signatureHeader: signature,
          appSecret: config.WHATSAPP_APP_SECRET,
        });
        if (!isValid) {
          logger.warn('Rejected WhatsApp webhook with invalid signature');
          return reply.code(401).send({ error: 'Invalid webhook signature' });
        }
      }

      let parsed;
      try {
        parsed = parseMetaWebhookPayload(request.body);
      } catch (err) {
        logger.warn({ err }, 'Invalid WhatsApp webhook payload');
        return reply.code(400).send({ error: 'Invalid webhook payload' });
      }

      // Process delivery status updates (sent/delivered/read/failed)
      for (const statusEvent of parsed.statuses) {
        try {
          await deps.notificationLogs.updateStatusByWhatsappMessageId(
            statusEvent.whatsappMessageId,
            statusEvent.status,
            statusEvent.errorMessage
          );
        } catch (err) {
          logger.error(
            { err, statusEvent },
            'Failed to persist WhatsApp message status update'
          );
        }
      }

      // Deduplicate & enqueue inbound messages without waiting for AI/transcription
      const queue = getIncomingMessagesQueue();
      for (const msg of parsed.messages) {
        // Optional sender allowlist check
        if (config.allowedSenders.size > 0 && !config.allowedSenders.has(msg.from)) {
          logger.warn({ from: msg.from }, 'Ignored message from unauthorized sender');
          continue;
        }

        const user = await deps.userRepo.findOrCreateByWhatsappId(msg.from, msg.profileName);
        await deps.userRepo.touchLastInbound(user.id, msg.timestamp);

        const { record, inserted } = await deps.messageRepo.insertIdempotent({
          userId: user.id,
          whatsappMessageId: msg.whatsappMessageId,
          direction: 'inbound',
          messageType: msg.type,
          originalContent: msg.text ?? msg.caption ?? null,
          isForwarded: msg.isForwarded,
          replyToWhatsappId: msg.replyToWhatsappMessageId,
          mediaId: msg.mediaId,
          mediaMimeType: msg.mediaMimeType,
          processingStatus: 'queued',
        });

        if (!inserted) {
          logger.info(
            { whatsappMessageId: msg.whatsappMessageId },
            'Duplicate webhook message ignored'
          );
          continue;
        }

        await queue.add(
          'process-incoming-message',
          {
            messageRecordId: record.id,
            userId: user.id,
            message: msg,
          },
          {
            jobId: `in_${msg.whatsappMessageId}`,
          }
        );
      }

      return reply.code(200).send({ received: true });
    }
  );
}
