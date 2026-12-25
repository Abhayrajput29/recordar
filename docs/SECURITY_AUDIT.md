# Recordar — Security Audit

**Date:** 2026-12-24

## Controls Verified in Code

| Control | Implementation | Verified |
| --- | --- | --- |
| Webhook HMAC-SHA256 verification | `verifyMetaWebhookSignature()` (`X-Hub-Signature-256`, raw body, `crypto.timingSafeEqual`) | Unit tested |
| Webhook verify token | `timingSafeEqualSecret()` (SHA-256 fixed-length comparison) | Unit tested |
| Admin API authentication | `requireAdminApiKey` using `timingSafeEqualSecret()` | Verified in code |
| Database SQL injection defense | 100% parameterized `pg` queries (`$1, $2...`) | Verified in code |
| Cross-user isolation | All reminder/note/pending-action reads & mutations scope by `user_id` | Verified in code |
| Row Level Security (Supabase) | `migrations/002_production_hardening.sql` adds explicit `deny_public_all` (`USING (FALSE) WITH CHECK (FALSE)`) on all 9 tables | Verified in SQL migration |
| UUID validation | `isValidUuid()` rejects malformed/injected IDs before DB queries | Unit tested |
| Prompt-injection hardening | Untrusted content isolated in `<untrusted_user_message>` / `<untrusted_context>` + `hasSuspiciousPromptInjection()` flagging | Tested across all 7 injection cases in eval dataset |
| Secret redaction | `pino` `redact` paths strip auth headers, API keys, tokens, and `DATABASE_URL` | Verified in `src/config/logger.ts` |
| Media & upload safety | `MAX_MEDIA_SIZE_BYTES`, audio MIME allowlist, `%PDF` header check, automatic temp audio deletion | Unit tested |

## Remaining External Checks

- Verify Supabase RLS policies against a live `anon` key (`SELECT * FROM reminders` must return 0 rows / denied).
- Enable HTTPS/TLS termination on Railway or reverse proxy before registering the Meta webhook URL.
- Rotate `ADMIN_API_KEY`, `WHATSAPP_VERIFY_TOKEN`, and Meta permanent token if ever exposed.
