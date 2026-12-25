# Recordar — Controlled Load Test Report

**Date:** 2026-12-24T15:15:21.314Z  
**Script:** `tests/load/load-sim.ts` (`npx tsx tests/load/load-sim.ts`)  
**Runtime:** Node.js `v26.11.1` on macOS (local machine)

## Scope & Honest Limitations

This benchmark measures **in-process webhook CPU pipeline throughput** only:
- HMAC-SHA256 signature verification (`verifyMetaWebhookSignature`)
- JSON + Zod webhook validation (`parseMetaWebhookPayload`)
- Input sanitization & prompt-injection screening (`sanitizeUserText`, `hasSuspiciousPromptInjection`)
- Deterministic notification idempotency key derivation (`buildNotificationIdempotencyKey`)

It does **NOT** measure external Meta WhatsApp Cloud API throughput, OpenAI API latency, PostgreSQL connection pool saturation, or Redis/BullMQ queue throughput.

## Measured Results

| Concurrency | Errors | Error Rate | Total (ms) | Throughput (req/s) | p50 (ms) | p95 (ms) | p99 (ms) | RSS After (MB) | RSS Delta (MB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 0 | 0% | 5.37 | 18,630.9 | 0.026 | 0.069 | 0.364 | 38.90 | +2.66 |
| 500 | 0 | 0% | 8.03 | 62,298.5 | 0.013 | 0.024 | 0.043 | 43.71 | +3.09 |
| 1,000 | 0 | 0% | 13.95 | 71,691.9 | 0.012 | 0.017 | 0.045 | 44.60 | +0.88 |

## Takeaways

- Webhook verification, validation, and sanitization add negligible CPU latency (< 0.4 ms p99 even at 1,000 concurrent requests) and minimal memory overhead (< 4 MB RSS delta).
- Real production bottlenecks will be **OpenAI API latency**, **WhatsApp Cloud API rate limits**, and **PostgreSQL pool sizing (`DATABASE_POOL_MAX`)**.
- Because webhooks enqueue immediately to BullMQ and return `200 OK`, slow AI/transcription jobs do not block Meta webhook retries.
