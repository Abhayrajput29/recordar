# Training & Evaluation Guide

## Available npm Scripts

```bash
npm run dataset:generate   # Regenerate all 24 JSONL files + data/manifest.json
npm run dataset:validate   # Validate JSON, dates, times, intents, IDs, secrets, count >= 5,000
npm run dataset:dedupe     # Verify zero exact normalized duplicates within splits
npm run dataset:leakage    # Verify zero exact cross-split train/eval leakage
npm run eval:offline       # Deterministic prompt-boundary, date, and injection check (all 1,393 eval cases)
npm run eval:live          # Run stratified live LLM evaluation (default --limit 24 --delay-ms 1500)
npm run eval:report        # Print combined manifest + latest offline/live evaluation summary
```

## Running a Custom Resumable Live Evaluation

```bash
npx tsx scripts/evaluate-reminder-understanding.ts --live --limit 40 --delay-ms 2000
```

- Respects free-tier API rate limits via `--delay-ms`.
- Never sends any WhatsApp messages or modifies production reminders/notes.
- Writes structured JSON results to `data/eval-results/latest-live.json` (model ID, prompt version, per-language & per-category accuracy, false-positive reminder count, latency, and sample failures).
- Remember: **never modify expected gold labels to raise accuracy** — fix prompts, schema, or runtime guardrails instead, then re-run and compare.
