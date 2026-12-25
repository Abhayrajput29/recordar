# Recordar — Phase 2 Production Readiness Audit

**Date:** 2026-12-24  
**Scope:** Full codebase inspection of `src/`, `migrations/`, `tests/`, and configuration.

## Findings & Resolution Summary

| ID | Severity | Area | Finding | Status |
| --- | --- | --- | --- | --- |
| AUD-01 | **CRITICAL** | Meta Compliance | `NotificationService.deliverReminder` & `deliverSummary` failed **open** when `whatsapp_templates` had no row (`templateRecord === null`), risking unapproved sends outside the 24h window. | **Fixed** — Fail-closed check (`!templateRecord || templateRecord.approval_status !== 'APPROVED'`) + unit tested. |
| AUD-02 | **CRITICAL** | Delivery Reliability | `NotificationLogRepository.claimIdempotencySlot` used `ON CONFLICT DO NOTHING`, permanently blocking BullMQ retries after transient delivery failures. | **Fixed** — Atomic reclaim on `failed` (within `maxAttempts`) or stale `pending` (>2 min) rows while never reclaiming `sent`/`delivered`/`read`. Added `migrations/002_production_hardening.sql`. |
| AUD-03 | **CRITICAL** | Crash Recovery | Messages left in `processing` after a worker crash had no timestamp/attempt tracking or recovery query. | **Fixed** — Added `processing_started_at`, `processing_attempts`, partial index, `findStuckProcessingMessages()`, and `markStuckAsFailed()`. |
| AUD-04 | **CRITICAL** | External API Resilience | Meta Graph API `fetch()` calls had no timeout and treated permanent 4xx errors the same as transient 429/5xx errors. | **Fixed** — Added `AbortSignal.timeout(WHATSAPP_TIMEOUT_MS)`, classified `retryable` errors, and wrapped non-retryable failures in BullMQ `UnrecoverableError`. |
| AUD-05 | **HIGH** | AI Safety | `IncomingMessageProcessor` did not enforce a minimum confidence threshold or guard against past-dated one-time reminders. | **Fixed** — Enforced `AI_MIN_CONFIDENCE` (default `0.7`) and >2 min past-date clarification guard + unit tested. |
| AUD-06 | **HIGH** | Input Validation | Non-UUID `target_reminder_id` / `target_note_id` from AI output could trigger PostgreSQL `22P02` errors. | **Fixed** — Added `isValidUuid()` validation before DB lookups. |
| AUD-07 | **HIGH** | Webhook / Auth Security | `WHATSAPP_VERIFY_TOKEN` and `ADMIN_API_KEY` comparisons leaked length timing or used plain `===`. | **Fixed** — Added SHA-256 constant-time `timingSafeEqualSecret()` and applied to both. |
| AUD-08 | **MEDIUM** | Recurring Reminders | Rescheduling a recurring reminder via `updateReminder({ dueAt })` did not update `recurrence_rule.hour` / `minute`, causing the next occurrence to snap back to the old time. | **Fixed** — Updates wall-clock `hour`/`minute` in the reminder's timezone when rescheduling + unit tested. |
| AUD-09 | **MEDIUM** | Media Safety | Empty audio buffers, oversized audio buffers, and malformed PDFs (missing `%PDF` header) were not rejected prior to disk write/parse. | **Fixed** — Added validation guards & `sanitizeUserText()` on extracted text + unit tested. |
| AUD-10 | **MEDIUM** | Timezone Robustness | Invalid timezone strings could break `formatFriendlyDateTime`; summary tick window could miss times wrapping midnight. | **Fixed** — Added safe timezone fallback and modular midnight-wrap window calculation (`isWithinSummaryWindow`). |
| AUD-11 | **LOW** | Concurrency | Reminders table lacked an optimistic locking `version` column. | **Fixed** — Added `version` column in `migrations/002_production_hardening.sql`. |

## Unverified (Requires Live Infrastructure)

The following items require real external credentials/services not present in this local environment:
- Live **Supabase** execution (note: **both migrations `001_initial_schema.sql` and `002_production_hardening.sql` plus 37 schema/RLS/isolation/retry checks were verified in Phase 3 against a real local PostgreSQL instance**).
- Live Redis + BullMQ restart/flush recovery test.
- Live OpenAI API structured-output accuracy benchmark on the 160-case dataset.
- Live Meta WhatsApp Cloud API delivery, media download, and approved template verification.
