# Recordar — Live Meta WhatsApp Integration Checklist

Status legend: **Code Ready** (implemented & verified locally) vs **Pending External Setup** (requires Meta/Supabase/Redis/OpenAI accounts).

| Feature | Code Status | Live Verification |
| --- | --- | --- |
| Webhook challenge verification (`GET /webhooks/whatsapp`) | Code Ready (constant-time token check) | Pending Meta App setup |
| Webhook signature verification (`X-Hub-Signature-256`) | Code Ready (unit tested) | Pending `WHATSAPP_APP_SECRET` |
| Incoming text messages | Code Ready | Pending live number |
| Incoming voice notes (`audio/ogg`, `mp3`, `m4a`, `wav`) | Code Ready (size/MIME/empty guards) | Pending Meta token + `OPENAI_API_KEY` |
| Incoming images & OCR | Code Ready | Pending Meta token + `OPENAI_API_KEY` |
| Incoming PDF/text documents | Code Ready (`%PDF` header + sanitization) | Pending live media test |
| Outgoing text & interactive reply buttons | Code Ready (timeout + error classification) | Pending live send test |
| Interactive lists | Code Ready (`sendInteractiveList`) | Pending live send test |
| 24-hour customer service window check | Code Ready (unit tested) | Pending live expiry test |
| Fail-closed utility template enforcement | Code Ready (unit tested) | Pending Meta template approval |
| Delivery & read status webhook tracking | Code Ready | Pending live status webhook |
| Media download expiration / size limits | Code Ready (`MAX_MEDIA_SIZE_BYTES`, timeout) | Pending live test |
| API rate-limit retry handling (`429`/`5xx` retryable, `4xx` non-retryable) | Code Ready (`UnrecoverableError`) | Pending live test |

## Required Go-Live Steps

1. Set all variables in `.env` (see `.env.example`).
2. Run `npm run migrate` on Supabase PostgreSQL (applies `001_initial_schema.sql` and `002_production_hardening.sql`).
3. Run the Phase 3 read-only/staging verification scripts:
   - `npx tsx scripts/verify-db.ts` (37/37 verified on local PostgreSQL; re-run on Supabase)
   - `npx tsx scripts/verify-redis.ts`
   - `npx tsx scripts/verify-openai-eval.ts`
   - `npx tsx scripts/verify-whatsapp.ts`
4. Verify Redis connectivity via `GET /health`.
5. Submit `recordar_reminder_alert` and `recordar_daily_summary` utility templates in Meta Business Manager and register approval via `POST /api/admin/templates`.
6. Send one live test text, one voice note, and one forwarded message to verify end-to-end delivery.
