# Architecture

Recordar is a modular monolith built with Node.js, TypeScript, Fastify, PostgreSQL (Supabase), Redis/BullMQ, OpenAI, and the official Meta WhatsApp Business Cloud API.

## Request & Job Flow

1. **Fast Webhook Ingestion (`POST /webhooks/whatsapp`)**
   - Verifies `X-Hub-Signature-256` HMAC-SHA256 against the raw request body.
   - Validates payload with Zod (`parseMetaWebhookPayload`).
   - Records delivery status updates (`sent`, `delivered`, `read`, `failed`).
   - Deduplicates inbound messages using `UNIQUE(whatsapp_message_id)` in PostgreSQL.
   - Enqueues processing onto BullMQ `recordar-incoming-messages` and returns `200 OK` immediately.

2. **Background Message Processing (`IncomingMessageProcessor`)**
   - Downloads & transcribes voice notes (`TranscriptionService`) or extracts text from images/PDFs (`MediaExtractionService`), deleting temp audio files afterward.
   - Loads user preferences, active reminders, recent notes, recent messages, and any open `pending_actions`.
   - Calls `OpenAIIntentEngine` with Structured Outputs validated by Zod (`aiAnalysisResultSchema`).
   - Treats all user/forwarded text as untrusted data inside `<untrusted_user_message>` tags.
   - Executes validated backend service methods (reminders, notes, preferences, pending clarifications).

3. **Persistent Scheduling & Meta-Compliant Delivery**
   - PostgreSQL is the source of truth for reminders.
   - `BullMQSchedulerService` schedules delayed `due` and `advance` jobs in Redis.
   - On startup, `reconcilePendingReminders()` restores any missing jobs after a Redis flush or server restart.
   - `NotificationService` claims an idempotency key in `notification_logs` before sending to prevent duplicates.
   - Checks Meta's 24-hour customer service window (`evaluateCustomerServiceWindow`):
     - **Open window**: sends free-form text or interactive `Mark Done / Snooze 15m / Snooze 1h` buttons.
     - **Closed window**: requires an `APPROVED` utility template in `whatsapp_templates`; otherwise safely skips and logs.
