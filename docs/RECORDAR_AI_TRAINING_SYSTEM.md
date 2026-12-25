# Recordar AI Training & Understanding System

**Prompt Version:** `2.0.0` (`src/modules/ai/ai.prompts.ts`)  
**Dataset Version:** `1.0.0` (`data/manifest.json`)  
**Runtime Model:** Configurable via `OPENAI_MODEL` (currently `gemini-2.5-flash` via OpenAI-compatible endpoint)

## Architecture

Recordar separates **deterministic safety/data logic** from **LLM semantic understanding**:

1. **Untrusted Input Boundary**: Every inbound message, voice transcript, OCR output, and forwarded message is sanitized (`sanitizeUserText`), checked for injection markers (`hasSuspiciousPromptInjection`), and wrapped inside `<untrusted_user_message>` / `<untrusted_context>`.
2. **Structured Output Extraction**: `OpenAIIntentEngine` returns a typed JSON payload validated strictly by Zod (`aiAnalysisResultSchema`).
3. **Runtime Guardrails** (`IncomingMessageProcessor`):
   - `AI_MIN_CONFIDENCE` (`0.7`) blocks auto-scheduling uncertain mutations.
   - Past-date guard (>2 minutes ago) refuses to silently schedule past one-time reminders.
   - `UNSUPPORTED_TRIGGER` explains location/app/message trigger limitations honestly and offers fixed-time alternatives.
   - `isValidUuid()` blocks malformed or hallucinated IDs before PostgreSQL queries.
   - Persistent alarm (`repeat_until_reply`) is hard-capped at `max_nag_attempts` (default `15`).

## Taxonomy Alignment

The dataset uses a 44-intent fine-grained taxonomy (`RichIntent` in `scripts/dataset/schema.ts`) mapped deterministically via `RICH_TO_RUNTIME_INTENT` to Recordar's runtime `IntentType` (`src/modules/ai/ai.schema.ts`).

## Improvement Strategy (No Premature Fine-Tuning)

1. Generate & validate strictly disjoint `training/` and `evaluation/` JSONL datasets.
2. Run offline boundary/date/injection checks (`npm run eval:offline`).
3. Run controlled live model evaluation (`npm run eval:live`).
4. Group real failures by root cause in `docs/AI_FAILURE_ANALYSIS.md`.
5. Refine prompts, schema, or guards — never alter gold labels to inflate scores.
6. Add every real-world bug to `data/evaluation/regression_cases.jsonl`.
7. Consider fine-tuning only if prompt refinement plateaus on the held-out evaluation split.
