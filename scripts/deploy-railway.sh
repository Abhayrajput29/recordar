#!/usr/bin/env bash
set -euo pipefail

# Deploy Recordar API to Railway and sync secrets directly from .env
# without printing any secret values to stdout.

if ! command -v railway >/dev/null 2>&1; then
  echo "railway CLI not found. Install with: npm install -g @railway/cli"
  exit 1
fi

if [ ! -f .env ]; then
  echo ".env not found."
  exit 1
fi

railway link --project 5370341a-9d5d-492a-8720-23f98abe14b1 --environment production --service recordar-api

node -e '
const fs = require("fs");
const { execFileSync } = require("child_process");
require("dotenv").config();

const secretKeys = [
  "DATABASE_URL",
  "OPENAI_API_KEY",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_VERIFY_TOKEN",
  "WHATSAPP_APP_SECRET",
  "ADMIN_API_KEY",
];

const args = ["variable", "set", "--service", "recordar-api", "--skip-deploys"];
for (const k of secretKeys) {
  const val = process.env[k];
  if (!val || val.includes("YOUR_") || val.includes("your_")) {
    throw new Error(`Missing or placeholder secret in .env: ${k}`);
  }
  args.push(`${k}=${val}`);
}

execFileSync("railway", args, { stdio: "inherit" });
console.log("Synced 6 secret variables to Railway recordar-api (values not printed).");
'

railway up --service recordar-api --detach
echo "Deployment triggered! Watch status in Railway Dashboard or run: railway logs --service recordar-api"
