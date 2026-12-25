import fs from 'fs';
import path from 'path';
import { DateTime } from 'luxon';
import { DatasetExample, RICH_TO_RUNTIME_INTENT } from './dataset/schema';
import { intentTypeSchema } from '../src/modules/ai/ai.schema';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SECRET_RE = /(sk-[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z\-_]{25,}|EAAG[0-9A-Za-z]{20,}|postgres:\/\/[^:]+:[^@]+@)/;

export function loadAllExamples(dataRoot = path.resolve(process.cwd(), 'data')): {
  examples: DatasetExample[];
  fileErrors: string[];
} {
  const examples: DatasetExample[] = [];
  const fileErrors: string[] = [];

  for (const split of ['training', 'evaluation']) {
    const dir = path.join(dataRoot, split);
    if (!fs.existsSync(dir)) {
      fileErrors.push(`Missing directory: ${dir}`);
      continue;
    }
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
    for (const file of files) {
      const lines = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      lines.forEach((line, idx) => {
        try {
          examples.push(JSON.parse(line) as DatasetExample);
        } catch {
          fileErrors.push(`Invalid JSON in ${split}/${file}:${idx + 1}`);
        }
      });
    }
  }
  return { examples, fileErrors };
}

function main(): void {
  const { examples, fileErrors } = loadAllExamples();
  const errors: string[] = [...fileErrors];
  const ids = new Set<string>();
  const runtimeIntents = new Set<string>(intentTypeSchema.options);

  for (const ex of examples) {
    if (!ex.id || ids.has(ex.id)) {
      errors.push(`Duplicate or missing id: ${ex.id}`);
    }
    ids.add(ex.id);

    if (!ex.user_message || !ex.user_message.trim()) {
      errors.push(`Empty user_message in ${ex.id}`);
    }
    if (SECRET_RE.test(ex.user_message)) {
      errors.push(`Potential secret detected in ${ex.id}`);
    }
    if (!DateTime.fromISO(ex.reference_datetime).isValid) {
      errors.push(`Invalid reference_datetime in ${ex.id}: ${ex.reference_datetime}`);
    }
    if (!DateTime.now().setZone(ex.timezone).isValid) {
      errors.push(`Invalid timezone in ${ex.id}: ${ex.timezone}`);
    }
    if (!(ex.expected_intent in RICH_TO_RUNTIME_INTENT)) {
      errors.push(`Unknown expected_intent in ${ex.id}: ${ex.expected_intent}`);
    }
    if (!runtimeIntents.has(ex.expected_runtime_intent)) {
      errors.push(`Unknown expected_runtime_intent in ${ex.id}: ${ex.expected_runtime_intent}`);
    }
    for (const act of ex.expected_actions ?? []) {
      if (act.date !== null && !DATE_RE.test(act.date)) {
        errors.push(`Invalid action date format in ${ex.id}: ${act.date}`);
      }
      if (act.date !== null && !DateTime.fromISO(act.date).isValid) {
        errors.push(`Impossible calendar date in ${ex.id}: ${act.date}`);
      }
      if (act.time !== null && !TIME_RE.test(act.time)) {
        errors.push(`Invalid action time format in ${ex.id}: ${act.time}`);
      }
    }
  }

  const meetsMin = examples.length >= 5000;
  if (!meetsMin) {
    errors.push(`Dataset count ${examples.length} is below required minimum 5000`);
  }

  const summary = {
    status: errors.length === 0 ? 'PASS' : 'FAIL',
    total_examples: examples.length,
    training_examples: examples.filter((e) => e.split === 'training').length,
    evaluation_examples: examples.filter((e) => e.split === 'evaluation').length,
    error_count: errors.length,
    sample_errors: errors.slice(0, 20),
  };

  console.log(JSON.stringify(summary, null, 2));
  if (errors.length > 0) process.exit(1);
}

if (require.main === module) {
  main();
}
