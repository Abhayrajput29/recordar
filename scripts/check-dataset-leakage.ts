import { loadAllExamples } from './validate-reminder-dataset';
import { normalizeTextForDedupe } from './dataset/schema';

function main(): void {
  const { examples } = loadAllExamples();
  const trainSet = new Set<string>();
  const evalExamples = examples.filter((e) => e.split === 'evaluation');

  for (const ex of examples) {
    if (ex.split === 'training') {
      trainSet.add(normalizeTextForDedupe(ex.user_message));
    }
  }

  const leaked: Array<{ evalId: string; text: string }> = [];
  for (const ex of evalExamples) {
    const norm = normalizeTextForDedupe(ex.user_message);
    if (trainSet.has(norm)) {
      leaked.push({ evalId: ex.id, text: ex.user_message });
    }
  }

  const result = {
    status: leaked.length === 0 ? 'PASS' : 'FAIL',
    training_unique_normalized: trainSet.size,
    evaluation_checked: evalExamples.length,
    exact_cross_split_leakage: leaked.length,
    sample_leaks: leaked.slice(0, 10),
  };

  console.log(JSON.stringify(result, null, 2));
  if (leaked.length > 0) process.exit(1);
}

main();
