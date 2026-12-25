# Recordar

**Production-ready intelligent, multilingual WhatsApp reminder and personal notes assistant.**

Recordar lives inside WhatsApp. Send natural text messages, voice notes, or forwarded messages in English, Hindi (Devanagari), or Hinglish — no rigid commands or syntax required.

## Core Features

- **Natural-language & multilingual intent engine** (OpenAI Structured Outputs + Zod) for English, Hindi, and Hinglish.
- **Reliable reminder scheduling** backed by **Supabase PostgreSQL** (source of truth) + **BullMQ / Redis** (persistent delayed jobs & retries). Never uses in-memory `setTimeout`.
- **Recurring reminders** powered by `rrule` + `luxon` (daily, weekly, weekdays, monthly, yearly) with timezone & DST safety.
- **Voice-note intelligence** using Meta Media API download + Whisper multilingual transcription + low-confidence safety check + automatic temp file cleanup.
- **Forwarded message & OCR intelligence** (images via configured vision model, PDFs via `pdf-parse`, confirmation prompts before saving).
- **Personal notes & memory** with PostgreSQL full-text search + multilingual `ILIKE` fallback, deletion, clearing, and export.
- **Proactive intelligence** (conflict/duplicate hints, configurable daily/weekly summaries).
- **Meta WhatsApp Business Cloud API compliance**: HMAC-SHA256 webhook verification, 24-hour customer service window enforcement, utility template fallback, delivery status tracking, and idempotent message processing.

## Quick Start

```bash
cp .env.example .env
# Fill in DATABASE_URL, REDIS_URL, OPENAI_API_KEY, and Meta WhatsApp credentials
npm install
npm run migrate
npm run dev
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/SETUP.md](docs/SETUP.md)
- [docs/WHATSAPP_SETUP.md](docs/WHATSAPP_SETUP.md)
- [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md)
- [docs/TESTING.md](docs/TESTING.md)
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)

## Scripts

- `npm run dev` — Run with `tsx watch`
- `npm run build` — Compile TypeScript to `dist/`
- `npm run start` — Run compiled production server
- `npm run typecheck` — Type-check without emitting
- `npm run migrate` — Apply SQL migrations in `migrations/`
- `npm test` — Run all Vitest unit, integration & E2E tests
