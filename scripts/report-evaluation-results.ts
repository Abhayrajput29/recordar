import fs from 'fs';
import path from 'path';

function main(): void {
  const manifestPath = path.resolve(process.cwd(), 'data/manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error('data/manifest.json not found. Run npm run dataset:generate first.');
    process.exit(1);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const livePath = path.resolve(process.cwd(), 'data/eval-results/latest-live.json');
  const offlinePath = path.resolve(process.cwd(), 'data/eval-results/latest-offline.json');

  const out = {
    dataset_version: manifest.dataset_version,
    total_examples: manifest.total_examples,
    split_counts: manifest.split_counts,
    language_distribution: manifest.language_distribution,
    difficulty_distribution: manifest.difficulty_distribution,
    latest_offline_eval: fs.existsSync(offlinePath)
      ? JSON.parse(fs.readFileSync(offlinePath, 'utf8'))
      : null,
    latest_live_eval: fs.existsSync(livePath)
      ? JSON.parse(fs.readFileSync(livePath, 'utf8'))
      : null,
  };

  console.log(JSON.stringify(out, null, 2));
}

main();
