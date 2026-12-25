import { loadAllExamples } from './validate-reminder-dataset';
import { normalizeTextForDedupe } from './dataset/schema';

function main(): void {
  const { examples } = loadAllExamples();
  const seen = new Map<string, string>();
  const duplicates: Array<{ id: string; duplicateOf: string; split: string }> = [];

  for (const ex of examples) {
    const key = `${ex.split}::${normalizeTextForDedupe(ex.user_message)}`;
    const existing = seen.get(key);
    if (existing) {
      duplicates.push({ id: ex.id, duplicateOf: existing, split: ex.split });
    } else {
      seen.set(key, ex.id);
    }
  }

  const result = {
    status: duplicates.length === 0 ? 'PASS' : 'FAIL',
    total_checked: examples.length,
    exact_normalized_duplicates: duplicates.length,
    sample_duplicates: duplicates.slice(0, 15),
  };

  console.log(JSON.stringify(result, null, 2));
  if (duplicates.length > 0) process.exit(1);
}

main();
