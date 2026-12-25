-- Recordar Phase 2: Production Hardening Migration
-- Adds lock/retry columns for crash recovery, notification retry reclamation,
-- optimistic locking version on reminders, and explicit deny-all RLS policies.

-- 1. Messages: track processing start time & retry count for stuck-job recovery
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS processing_attempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_messages_stuck_processing
  ON messages (processing_started_at ASC)
  WHERE processing_status = 'processing';

-- 2. Notification Logs: add updated_at for stale pending lock reclamation
ALTER TABLE notification_logs
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_attempted_at TIMESTAMPTZ;

DROP TRIGGER IF EXISTS trg_notification_logs_updated_at ON notification_logs;
CREATE TRIGGER trg_notification_logs_updated_at
  BEFORE UPDATE ON notification_logs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_notification_logs_retryable
  ON notification_logs (delivery_status, updated_at)
  WHERE delivery_status IN ('failed', 'pending');

-- 3. Reminders: optimistic locking version for concurrent updates & post-delivery safety
ALTER TABLE reminders
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- 4. Explicit deny-all RLS policies for anon / authenticated Supabase roles
-- Backend service role / postgres table owner bypasses RLS automatically.
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users',
    'user_preferences',
    'messages',
    'reminders',
    'notes',
    'notification_logs',
    'pending_actions',
    'whatsapp_templates',
    'audit_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS deny_public_all ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY deny_public_all ON %I FOR ALL USING (FALSE) WITH CHECK (FALSE)',
      tbl
    );
  END LOOP;
END $$;
