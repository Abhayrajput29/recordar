# Deployment (Railway / Always-On Host)

1. Provision **PostgreSQL** (Supabase) and **Redis** (Railway Redis or Upstash).
2. Deploy this repository with:
   - Build command: `npm run build`
   - Start command: `npm run start`
   - Health check path: `/health/live` (or `/health` once DB & Redis are attached)
3. Set all required environment variables from `.env.example` (`NODE_ENV=production`, `DATABASE_SSL=true` for Supabase).
4. Run migrations once before or during release:
   ```bash
   npm run migrate
   ```
5. Register your HTTPS URL with Meta WhatsApp Business Cloud API (`https://<your-domain>/webhooks/whatsapp`).
6. Confirm Meta approves your utility templates and update their status via `POST /api/admin/templates`.

## Secret Rotation & Backup Strategy

- **Backups:** Enable daily automated Supabase PostgreSQL backups and point-in-time recovery (PITR) before opening to production users.
- **Redis Recovery:** PostgreSQL is the source of truth; on restart or Redis flush, `reconcilePendingReminders()` automatically restores missing delayed BullMQ jobs (or trigger `POST /api/admin/scheduler/reconcile`).
- **Secret Rotation:** Rotate `ADMIN_API_KEY`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, and `OPENAI_API_KEY` through your host's secret manager and redeploy with zero downtime.
