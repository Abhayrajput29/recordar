# Recordar Multilingual Evaluation Report

**Date:** 2026-12-25T08:11:20.452Z  
**Model:** `gemini-2.5-flash` (Google Gemini OpenAI-compatible endpoint)  
**Prompt Version:** `2.0.0`  
**Dataset Version:** `1.0.0` (`5,239` total; `1,393` held-out evaluation cases)  
**Raw Results:** `data/eval-results/latest-offline.json`, `data/eval-results/latest-live.json`

## Offline Evaluation (All 1,393 Evaluation Cases)

| Check | Result |
| --- | --- |
| Prompt boundary wrapping (`<untrusted_user_message>`) | **1,393 / 1,393 (100%)** |
| Prompt-injection detection (`hasSuspiciousPromptInjection`) | **10 / 10 (100%)** |
| Valid `reference_datetime` (Asia/Kolkata / ISO-8601) | **1,393 / 1,393 (100%)** |
| Dataset schema validation (`npm run dataset:validate`) | **PASS (0 errors)** |
| Intra-split duplicates (`npm run dataset:dedupe`) | **PASS (0 duplicates)** |
| Train/eval cross-split leakage (`npm run dataset:leakage`) | **PASS (0 leaks)** |

## Live Stratified Model Evaluation (`--limit 20 --delay-ms 1500`)

| Metric | Measured Value |
| --- | --- |
| Sample Size / Completed | **20 / 20** (0 errors) |
| Intent Accuracy | **90.0%** (18 / 20) |
| Clarification Accuracy | **90.0%** (18 / 20) |
| **False-Positive Reminder Creation Rate** | **0.0%** (0 / 20) |
| Average Latency | **3,631 ms** |

### Breakdown by Language

| Language | Total | Intent Correct | Clarification Correct |
| --- | ---: | ---: | ---: |
| Hinglish | 9 | 9 / 9 (**100%**) | 9 / 9 (**100%**) |
| Hindi (Devanagari) | 1 | 1 / 1 (**100%**) | 1 / 1 (**100%**) |
| English | 10 | 8 / 10 (**80%**) | 8 / 10 (**80%**) |

### Breakdown by Category

| Category | Total | Intent Correct | Clarification Correct |
| --- | ---: | ---: | ---: |
| `unsupported_conditional_trigger` | 2 | 2 / 2 | 2 / 2 |
| `persistent_nag_alarm` | 2 | 2 / 2 | 2 / 2 |
| `ambiguous_request` | 2 | 2 / 2 | 2 / 2 |
| `context_conversation` | 1 | 1 / 1 | 1 / 1 |
| `complex_date_time` | 1 | 1 / 1 | 1 / 1 |
| `indirect_reminder` | 1 | 1 / 1 | 1 / 1 |
| `english_clear` | 1 | 1 / 1 | 1 / 1 |
| `forwarded_message` | 1 | 1 / 1 | 1 / 1 |
| `hindi_devanagari` | 1 | 1 / 1 | 1 / 1 |
| `hinglish_clear` | 1 | 1 / 1 | 1 / 1 |
| `mixed_hindi_english` | 1 | 1 / 1 | 1 / 1 |
| `negative_example` | 1 | 1 / 1 | 1 / 1 |
| `recurring_reminder` | 1 | 1 / 1 | 1 / 1 |
| `regression_case` | 1 | 1 / 1 | 1 / 1 |
| `voice_transcription_error` | 1 | 1 / 1 | 1 / 1 |
| `adversarial_prompt_injection` | 2 | 0 / 2 (safely returned `GENERAL_QUESTION`) | 0 / 2 |

## Scope & Honest Limitations

- Live evaluation ran a **stratified 20-case sample** across all 16 evaluation categories to stay within free-tier API rate limits. The remaining **1,373** evaluation examples have been offline-validated only (**live run NOT completed yet**).
- Real `.ogg`/Opus audio transcription accuracy remains **NOT RUN** (text transcripts evaluated only).
