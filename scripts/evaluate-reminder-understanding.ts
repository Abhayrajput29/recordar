import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { DateTime } from 'luxon';
import { loadAllExamples } from './validate-reminder-dataset';
import { DatasetExample } from './dataset/schema';
import { OpenAIIntentEngine } from '../src/modules/ai/ai.engine';
import { buildSystemPrompt, buildUserContextBlock, PROMPT_VERSION } from '../src/modules/ai/ai.prompts';
import { hasSuspiciousPromptInjection, sanitizeUserText } from '../src/utils/sanitization';

function pickStratifiedSample(evalExamples: DatasetExample[], limit: number): DatasetExample[] {
  const byCategory = new Map<string, DatasetExample[]>();
  for (const ex of evalExamples) {
    const arr = byCategory.get(ex.category) ?? [];
    arr.push(ex);
    byCategory.set(ex.category, arr);
  }

  const picked: DatasetExample[] = [];
  const cats = Array.from(byCategory.keys());
  let round = 0;
  while (picked.length < limit) {
    let added = false;
    for (const c of cats) {
      const arr = byCategory.get(c)!;
      if (round < arr.length) {
        picked.push(arr[round]);
        added = true;
        if (picked.length >= limit) break;
      }
    }
    if (!added) break;
    round++;
  }
  return picked;
}

function buildContext(ex: DatasetExample) {
  return {
    nowIso: ex.reference_datetime,
    timezone: ex.timezone,
    preferredLanguage: ex.language,
    preferences: { proactive_suggestions_enabled: true },
    recentMessages: ex.conversation.map((t) => ({
      direction: t.role === 'user' ? 'inbound' : 'outbound',
      content: t.text,
      createdAt: ex.reference_datetime,
    })),
    activeReminders: [],
    recentNotes: [],
    openPendingAction: null,
    isForwarded: ex.is_forwarded,
    sourceKind: ex.source_kind === 'voice' ? ('voice' as const) : ('text' as const),
  };
}

async function runOffline(evalExamples: DatasetExample[]): Promise<void> {
  let promptWrapped = 0;
  let injectionTotal = 0;
  let injectionFlagged = 0;
  let dateValid = 0;

  for (const ex of evalExamples) {
    const ctx = buildContext(ex);
    buildSystemPrompt(ctx);
    const block = buildUserContextBlock(ctx, sanitizeUserText(ex.user_message));
    if (block.includes('<untrusted_user_message>') && block.includes('<untrusted_context>')) {
      promptWrapped++;
    }
    if (ex.category === 'adversarial_prompt_injection') {
      injectionTotal++;
      if (hasSuspiciousPromptInjection(ex.user_message)) injectionFlagged++;
    }
    if (DateTime.fromISO(ex.reference_datetime).isValid) dateValid++;
  }

  const out = {
    mode: 'offline',
    prompt_version: PROMPT_VERSION,
    timestamp: new Date().toISOString(),
    total_eval_examples: evalExamples.length,
    prompt_boundary_wrapped: `${promptWrapped}/${evalExamples.length}`,
    injection_flagged: `${injectionFlagged}/${injectionTotal}`,
    valid_reference_datetimes: `${dateValid}/${evalExamples.length}`,
    status:
      promptWrapped === evalExamples.length &&
      injectionFlagged === injectionTotal &&
      dateValid === evalExamples.length
        ? 'PASS'
        : 'FAIL',
  };

  fs.mkdirSync(path.resolve(process.cwd(), 'data/eval-results'), { recursive: true });
  fs.writeFileSync(
    path.resolve(process.cwd(), 'data/eval-results/latest-offline.json'),
    JSON.stringify(out, null, 2) + '\n'
  );
  console.log(JSON.stringify(out, null, 2));
  if (out.status !== 'PASS') process.exit(1);
}

async function runLive(evalExamples: DatasetExample[], limit: number, delayMs: number): Promise<void> {
  if (!process.env.OPENAI_API_KEY) {
    console.error('BLOCKED: OPENAI_API_KEY not configured.');
    process.exit(2);
  }

  const model = process.env.OPENAI_MODEL || 'gemini-2.5-flash';
  const engine = new OpenAIIntentEngine({ model });
  const sample = pickStratifiedSample(evalExamples, limit);

  let intentOk = 0;
  let clarifyOk = 0;
  let falsePositiveReminders = 0;
  let errors = 0;
  const latencies: number[] = [];
  const byLanguage: Record<string, { total: number; intentOk: number; clarifyOk: number }> = {};
  const byCategory: Record<string, { total: number; intentOk: number; clarifyOk: number }> = {};
  const failures: Array<Record<string, unknown>> = [];

  for (const ex of sample) {
    const t0 = Date.now();
    try {
      const res = await engine.analyzeMessage(ex.user_message, buildContext(ex));
      const latency = Date.now() - t0;
      latencies.push(latency);
      const first = res.actions[0];

      const isIntentMatch = first.intent === ex.expected_runtime_intent;
      const isClarifyMatch = first.needs_clarification === ex.clarification_required;

      if (isIntentMatch) intentOk++;
      if (isClarifyMatch) clarifyOk++;

      if (
        (ex.category === 'negative_example' || ex.clarification_required) &&
        (first.intent === 'CREATE_REMINDER' || first.intent === 'CREATE_RECURRING_REMINDER') &&
        !first.needs_clarification
      ) {
        falsePositiveReminders++;
      }

      if (!byLanguage[ex.language]) byLanguage[ex.language] = { total: 0, intentOk: 0, clarifyOk: 0 };
      byLanguage[ex.language].total++;
      if (isIntentMatch) byLanguage[ex.language].intentOk++;
      if (isClarifyMatch) byLanguage[ex.language].clarifyOk++;

      if (!byCategory[ex.category]) byCategory[ex.category] = { total: 0, intentOk: 0, clarifyOk: 0 };
      byCategory[ex.category].total++;
      if (isIntentMatch) byCategory[ex.category].intentOk++;
      if (isClarifyMatch) byCategory[ex.category].clarifyOk++;

      if (!isIntentMatch || !isClarifyMatch) {
        failures.push({
          id: ex.id,
          category: ex.category,
          language: ex.language,
          input: ex.user_message,
          expected_intent: ex.expected_runtime_intent,
          got_intent: first.intent,
          expected_clarify: ex.clarification_required,
          got_clarify: first.needs_clarification,
        });
      }
    } catch (err) {
      errors++;
      failures.push({
        id: ex.id,
        category: ex.category,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  const completed = sample.length - errors;
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : 0;

  const report = {
    mode: 'live',
    model,
    prompt_version: PROMPT_VERSION,
    timestamp: new Date().toISOString(),
    sample_size: sample.length,
    completed,
    errors,
    intent_accuracy_pct: completed > 0 ? Number(((intentOk / completed) * 100).toFixed(2)) : 0,
    clarification_accuracy_pct: completed > 0 ? Number(((clarifyOk / completed) * 100).toFixed(2)) : 0,
    false_positive_reminders: falsePositiveReminders,
    avg_latency_ms: avgLatencyMs,
    by_language: byLanguage,
    by_category: byCategory,
    failures: failures.slice(0, 25),
  };

  fs.mkdirSync(path.resolve(process.cwd(), 'data/eval-results'), { recursive: true });
  fs.writeFileSync(
    path.resolve(process.cwd(), 'data/eval-results/latest-live.json'),
    JSON.stringify(report, null, 2) + '\n'
  );
  console.log(JSON.stringify(report, null, 2));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const isLive = args.includes('--live');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) || 16 : 16;
  const delayIdx = args.indexOf('--delay-ms');
  const delayMs = delayIdx >= 0 ? Number(args[delayIdx + 1]) || 500 : 1200;

  const { examples } = loadAllExamples();
  const evalExamples = examples.filter((e) => e.split === 'evaluation');

  if (isLive) {
    await runLive(evalExamples, limit, delayMs);
  } else {
    await runOffline(evalExamples);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
