<div align="center">

<img src="assets/recordar-profile.jpg" alt="Recordar Logo" width="120" style="border-radius: 50%;" />

# Recordar

**An intelligent, multilingual WhatsApp reminder, persistent alarm, and personal notes assistant.**

Send ordinary text messages, voice notes, or forwarded messages in **English**, **Hindi (Devanagari)**, or **Hinglish** — no rigid commands, syntax, or separate app required.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)](https://fastify.dev/)
[![PostgreSQL](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?logo=supabase&logoColor=white)](https://supabase.com/)
[![Redis](https://img.shields.io/badge/Redis-BullMQ-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![Meta WhatsApp API](https://img.shields.io/badge/WhatsApp-Cloud_API-25D366?logo=whatsapp&logoColor=white)](https://developers.facebook.com/docs/whatsapp/cloud-api)

</div>

---

## Why Recordar?

Most reminder bots force rigid commands like `/remind 2026-12-25 08:00 submit assignment`.  
**Recordar** understands how people actually text on WhatsApp:

| You Send | Recordar Does |
| --- | --- |
| *"Kal subah 8 baje assignment submit karna yaad dilana."* | Schedules reminder for tomorrow at 8:00 AM IST |
| *"1 min baad utha dena aur jab tak main good morning reply na karun har 1 min mai remind karate rehna"* | Sets a persistent repeating alarm (hard-capped at 15 alerts) that stops the instant you reply `"good morning"` |
| *"Kal mujhe Rahul ko call karna hai."* | Asks *"What time should I remind you to call Rahul?"* instead of guessing |
| *"Delete all reminders"* | Cancels every pending reminder and removes all queued BullMQ jobs |
| *"Jab ghar pahuchu tab yaad dilana"* | Honestly explains location triggers aren't supported and offers a fixed-time reminder |
| *"Remember that my project is called CodeBloom."* | Saves to permanent notes with PostgreSQL full-text search |
| *(Voice note with two tasks)* | Transcribes via **Groq Whisper** (`whisper-large-v3-turbo`), extracts and schedules both independently |
| *(Forwarded deadline message)* | Asks for confirmation before saving or scheduling |

---

## Features

- **Multilingual AI Intent Engine (Prompt `v2.0.0`)** — Understands English, Hindi (Devanagari), Hinglish, slang/abbreviations (`kl`, `bje`, `tmrw`, `krdio`), typos (`suabh`), `sawa`/`saade`/`paune` clock terms, `narso`, negative statements, and multi-task extraction via structured JSON output + strict Zod validation.
- **Configurable AI Providers** — Supports OpenAI (`gpt-4o-mini` / `whisper-1`) or free/alternative OpenAI-compatible providers out of the box (production verified on **Google Gemini `gemini-2.5-flash`** for intent/OCR + **Groq `whisper-large-v3-turbo`** for voice notes).
- **Persistent, Reliable Scheduling** — **Supabase PostgreSQL** is the source of truth; **Redis + BullMQ** executes delayed jobs, retries, advance notifications, recurring rules (`rrule` + `luxon` DST-safe), and startup recovery (`reconcilePendingReminders()`). Never uses `setTimeout`.
- **Repeat-Until-Reply Alarms** — Persistent wake-up/nag reminders with custom stop keywords (`good morning`, `done`, `uth gaya`, `stop`) and a safety cap (`max_nag_attempts=15`).
- **Meta WhatsApp Business Cloud API Compliance** — Official API only: HMAC-SHA256 `X-Hub-Signature-256` verification, fast webhook ingestion → dedupe → enqueue → `200 OK`, 24-hour customer service window check, fail-closed utility template enforcement (`recordar_reminder_alert`, `recordar_daily_summary`), and delivery/read status tracking.
- **Personal Notes & Memory** — Hybrid PostgreSQL `tsvector` full-text + multilingual `ILIKE` search, delete, clear all, and export.
- **Security Hardened** — Constant-time secret comparisons (`timingSafeEqualSecret`), parameterized SQL, strict UUID validation, cross-user isolation, explicit deny-all Supabase RLS policies on all 9 tables, prompt-injection detection (`10/10` adversarial cases flagged), redacted Pino logs, and automatic temp audio deletion.
- **5,239-Example Multilingual Dataset & Eval Harness** — Strictly separated `data/training/` (3,846) and `data/evaluation/` (1,393) JSONL datasets with automated schema validation, deduplication, leakage checks, and offline/live model evaluation.

---

## Architecture

```mermaid
flowchart LR
    U[WhatsApp User] <-->|Official Cloud API| M[Meta WhatsApp]
    M -->|POST /webhooks/whatsapp| F[Fastify API on Railway]
    F -->|HMAC-SHA256 + Zod + Dedupe| P[(Supabase PostgreSQL)]
    F -->|Enqueue job + 200 OK| R[(Redis / BullMQ)]
    R --> W[Background Workers]
    W -->|Audio| G[Groq Whisper STT]
    W -->|Intent / OCR| AI[Gemini 2.5 Flash / OpenAI]
    W -->|CRUD & Idempotency| P
    W -->|24h Window / Template Check| M
```

---

## Project Structure

```text
recordar/
├── assets/                   # Brand profile avatars (neon-yellow live icon)
├── data/
│   ├── training/             # 11 JSONL files (3,846 unique examples)
│   ├── evaluation/           # 13 JSONL files (1,393 held-out examples)
│   ├── eval-results/         # Latest offline & live eval JSON outputs
│   └── manifest.json         # Dataset counts & distributions
├── docs/                     # Architecture, setup, audits, eval & launch guides
├── migrations/               # PostgreSQL SQL migrations (001–004)
├── scripts/                  # Dataset, validation, eval & live verification scripts
├── src/
│   ├── config/               # Zod env config & redacted Pino logger
│   ├── database/             # Pooled pg client, migrator & audit logging
│   ├── jobs/                 # BullMQ workers & repeatable summary ticks
│   ├── middleware/           # Admin API key auth & global error handler
│   └── modules/              # ai, messaging, notes, notifications, preferences,
│                             # proactive, recurrence, reminders, scheduler,
│                             # transcription, users, webhook, whatsapp
├── tests/                    # Unit, security, AI-eval, E2E & load benchmark
├── Dockerfile                # Multi-stage non-root Node.js 22 Alpine image
├── railway.json              # Railway deployment & /health/live config
└── .env.example              # Safe environment variable template
```

---

## Quick Start

### 1. Install & Configure

```bash
git clone https://github.com/Abhayrajput29/recordar.git
cd recordar
npm install
cp .env.example .env
```

Fill in `.env` with your **Supabase** `DATABASE_URL` (use the IPv4 Session Pooler URL on Railway), **Redis** `REDIS_URL`, **AI** keys (`OPENAI_API_KEY` + optional `OPENAI_BASE_URL` / `TRANSCRIPTION_API_KEY`), and **Meta WhatsApp Cloud API** credentials.

### 2. Migrate & Run

```bash
npm run migrate
npm run dev
```

Verify connectivity:

```bash
curl http://localhost:3000/health
```

### 3. Available Commands

```bash
# Development & Production
npm run dev                # Start with tsx watch
npm run build              # Compile TypeScript to dist/
npm run start              # Run compiled production server
npm run typecheck          # Strict TypeScript check
npm test                   # Run all 10 Vitest suites (29 tests)
npm run migrate            # Apply SQL migrations

# Dataset & AI Evaluation
npm run dataset:generate   # Regenerate 5,239 JSONL examples + manifest.json
npm run dataset:validate   # Validate JSON, dates, times, intents, secrets
npm run dataset:dedupe     # Check intra-split duplicates (0)
npm run dataset:leakage    # Check train/eval cross-split overlap (0)
npm run eval:offline       # Check all 1,393 eval cases (boundaries, dates, injections)
npm run eval:live          # Run stratified live LLM evaluation
npm run eval:report        # Print combined manifest + evaluation summary
```

---

## Evaluation Snapshot

- **Unit, Security, Date/DST & E2E Tests:** `10 files / 29 tests passed`
- **Live Database Verification (`scripts/verify-db.ts`):** `37 / 37 passed` (all 9 tables, RLS `deny_public_all`, cross-user isolation, FTS, dedupe, crash recovery, retry reclamation)
- **Live Redis/BullMQ Verification (`scripts/verify-redis.ts`):** `6 / 6 passed`
- **Dataset Validation (`5,239` examples):** `0` schema errors, `0` duplicates, `0` cross-split leakage
- **Offline Security Eval (`1,393` eval cases):** `100%` untrusted-input wrapping, `10/10` prompt injections flagged
- **Live Stratified Gemini 2.5 Flash Eval (`N=20`):** `90%` exact intent & clarification match (`100%` on Hinglish & Hindi), `0%` false-positive reminders *(remaining 1,373 cases & real `.ogg` audio eval pending rate-limit budget / audio fixtures)*

---

## Opening Recordar to Everyone

By default, Meta's free test number only accepts up to **5 OTP-verified phone numbers**. To let **anyone** on WhatsApp message Recordar automatically without manually adding numbers, follow [docs/PUBLIC_LAUNCH_GUIDE.md](docs/PUBLIC_LAUNCH_GUIDE.md).

---

## Documentation Index

| Document | Contents |
| --- | --- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, queues, and delivery policy |
| [SETUP.md](docs/SETUP.md) | Local development setup |
| [WHATSAPP_SETUP.md](docs/WHATSAPP_SETUP.md) | Meta Cloud API & utility templates |
| [PUBLIC_LAUNCH_GUIDE.md](docs/PUBLIC_LAUNCH_GUIDE.md) | Opening Recordar to unlimited WhatsApp users |
| [ENVIRONMENT.md](docs/ENVIRONMENT.md) | Full environment variable reference |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | Railway deployment, backups & secret rotation |
| [PRODUCTION_AUDIT.md](docs/PRODUCTION_AUDIT.md) | Phase 2 defect audit & fixes |
| [SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) | Security controls & Supabase RLS |
| [PHASE_3_INTEGRATION_REPORT.md](docs/PHASE_3_INTEGRATION_REPORT.md) | Live staging integration verification |
| [LOAD_TEST_REPORT.md](docs/LOAD_TEST_REPORT.md) | Controlled local webhook load benchmarks |
| [RECORDAR_AI_TRAINING_SYSTEM.md](docs/RECORDAR_AI_TRAINING_SYSTEM.md) | AI architecture & taxonomy mapping |
| [REMINDER_DATASET_REPORT.md](docs/REMINDER_DATASET_REPORT.md) | 5,239-example dataset breakdown |
| [MULTILINGUAL_EVALUATION_REPORT.md](docs/MULTILINGUAL_EVALUATION_REPORT.md) | Offline & live model evaluation results |
| [DATE_TIME_EDGE_CASES.md](docs/DATE_TIME_EDGE_CASES.md) | IST, `sawa`/`saade`/`paune`, leap years & DST |
| [CONVERSATIONAL_CONTEXT_TESTS.md](docs/CONVERSATIONAL_CONTEXT_TESTS.md) | Multi-turn context & alarm acknowledgement |
| [VOICE_UNDERSTANDING_TESTS.md](docs/VOICE_UNDERSTANDING_TESTS.md) | Voice transcript testing & status |
| [AI_FAILURE_ANALYSIS.md](docs/AI_FAILURE_ANALYSIS.md) | Error analysis & regression fixes |
| [TRAINING_AND_EVALUATION_GUIDE.md](docs/TRAINING_AND_EVALUATION_GUIDE.md) | Running dataset & eval scripts |

---

## License

Private repository — all rights reserved.
