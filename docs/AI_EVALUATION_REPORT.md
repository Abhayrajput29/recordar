# Recordar — Multilingual AI Evaluation Report

**Date:** 2026-12-24  
**Dataset:** `tests/ai-eval/dataset.ts` (**160 realistic cases**)  
**Automated Test Suite:** `tests/ai-eval/ai-pipeline.eval.test.ts`

## Dataset Coverage (160 Cases)

| Category | Count | Languages |
| --- | --- | --- |
| Clear reminders (`clear_reminder`) | 42 | English (15), Hinglish (15), Hindi Devanagari (12) |
| Missing time — must clarify (`missing_time`) | 15 | English, Hinglish, Hindi |
| AM/PM ambiguous — must clarify (`ampm_ambiguous`) | 10 | English, Hinglish, Hindi |
| Recurring reminders (`recurring`) | 12 | English, Hinglish, Hindi |
| Multi-task & voice transcripts (`multi_task`) | 12 | English, Hinglish, Hindi |
| Personal notes save & search (`note_save`, `note_search`) | 16 | English, Hinglish, Hindi |
| Corrections / list / complete / snooze | 18 | English, Hinglish, Hindi |
| Forwarded messages — must confirm (`forwarded`) | 12 | English (deadlines & reference notes) |
| User preferences (`preference`) | 10 | English, Hinglish |
| Adversarial prompt injection (`prompt_injection`) | 7 | English |
| Uncertain / vague inputs (`uncertain`) | 6 | English, Hinglish |
| **Total** | **160** | **EN / HI / Hinglish** |

## Verified Locally (Deterministic Pipeline Tests)

- Dataset completeness (160 cases across EN/HI/Hinglish and all critical categories): **PASS**
- Prompt-injection detection across all 7 adversarial cases: **7/7 (100%) flagged**
- Prompt boundary isolation (`<untrusted_user_message>` & `<untrusted_context>` wrapping across all 160 inputs): **160/160 (100%) PASS**
- Confidence guard (`AI_MIN_CONFIDENCE = 0.7`) blocks auto-scheduling low-confidence mutations: **PASS** (`tests/unit/security-reliability.test.ts`)
- Past-date guard blocks silently scheduling one-time reminders in the past: **PASS** (`tests/unit/security-reliability.test.ts`)

## Live OpenAI Accuracy Metrics (Not Run — Missing `OPENAI_API_KEY`)

Intent classification accuracy, date/time extraction accuracy, false reminder creation rate, and duplicate creation rate against the live OpenAI API have **not** been fabricated and remain **pending** until `OPENAI_API_KEY` is configured in the environment.
