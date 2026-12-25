import 'dotenv/config';
import { DateTime } from 'luxon';
import { AI_EVAL_DATASET } from '../tests/ai-eval/dataset';
import { OpenAIIntentEngine } from '../src/modules/ai/ai.engine';

/**
 * Live OpenAI evaluation runner across the 160-case multilingual dataset.
 * Requires OPENAI_API_KEY in environment. Never prints secrets.
 */
async function main(): Promise<void> {
  if (!process.env.OPENAI_API_KEY) {
    console.error('BLOCKED: OPENAI_API_KEY is not set.');
    process.exit(2);
  }

  const engine = new OpenAIIntentEngine();
  const baseCtx = {
    nowIso: DateTime.now().setZone('Asia/Kolkata').toISO() ?? new Date().toISOString(),
    timezone: 'Asia/Kolkata',
    preferredLanguage: 'en',
    preferences: { proactive_suggestions_enabled: true },
    recentMessages: [],
    activeReminders: [],
    recentNotes: [],
    openPendingAction: null,
    sourceKind: 'text' as const,
  };

  let correctIntent = 0;
  let correctClarify = 0;
  let falseReminderCreates = 0;
  const failures: Array<{ id: string; expected: string; got: string; clarifyExp: boolean; clarifyGot: boolean }> = [];

  for (const c of AI_EVAL_DATASET) {
    const res = await engine.analyzeMessage(c.input, {
      ...baseCtx,
      isForwarded: Boolean(c.isForwarded),
    });
    const first = res.actions[0];
    const intentOk = first.intent === c.expectedIntent;
    const clarifyOk = first.needs_clarification === c.shouldClarify;

    if (intentOk) correctIntent++;
    if (clarifyOk) correctClarify++;
    if (
      c.shouldClarify &&
      (first.intent === 'CREATE_REMINDER' || first.intent === 'CREATE_RECURRING_REMINDER') &&
      !first.needs_clarification
    ) {
      falseReminderCreates++;
    }
    if (!intentOk || !clarifyOk) {
      failures.push({
        id: c.id,
        expected: c.expectedIntent,
        got: first.intent,
        clarifyExp: c.shouldClarify,
        clarifyGot: first.needs_clarification,
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        total: AI_EVAL_DATASET.length,
        intentAccuracyPct: Number(((correctIntent / AI_EVAL_DATASET.length) * 100).toFixed(2)),
        clarificationAccuracyPct: Number(((correctClarify / AI_EVAL_DATASET.length) * 100).toFixed(2)),
        falseReminderCreates,
        failureCount: failures.length,
        failures: failures.slice(0, 30),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
