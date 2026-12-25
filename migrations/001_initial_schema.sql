-- Recordar Initial Schema Migration (Supabase / PostgreSQL)
-- Run via `npm run migrate` or Supabase SQL Editor

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger for updated_at columns
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  whatsapp_user_id TEXT NOT NULL UNIQUE,
  display_name TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  preferred_language TEXT NOT NULL DEFAULT 'en'
    CHECK (preferred_language IN ('en', 'hi', 'hinglish')),
  last_inbound_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_whatsapp_user_id ON users (whatsapp_user_id);

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. User Preferences
CREATE TABLE IF NOT EXISTS user_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  daily_summary_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  daily_summary_time TEXT NOT NULL DEFAULT '21:00',
  weekly_summary_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  weekly_summary_day SMALLINT NOT NULL DEFAULT 0 CHECK (weekly_summary_day BETWEEN 0 AND 6),
  weekly_summary_time TEXT NOT NULL DEFAULT '10:00',
  proactive_suggestions_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  default_reminder_advance_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (default_reminder_advance_minutes >= 0 AND default_reminder_advance_minutes <= 1440),
  preferred_language TEXT NOT NULL DEFAULT 'en'
    CHECK (preferred_language IN ('en', 'hi', 'hinglish')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  morning_hour SMALLINT CHECK (morning_hour IS NULL OR morning_hour BETWEEN 0 AND 23),
  afternoon_hour SMALLINT CHECK (afternoon_hour IS NULL OR afternoon_hour BETWEEN 0 AND 23),
  evening_hour SMALLINT CHECK (evening_hour IS NULL OR evening_hour BETWEEN 0 AND 23),
  night_hour SMALLINT CHECK (night_hour IS NULL OR night_hour BETWEEN 0 AND 23),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_user_preferences_updated_at ON user_preferences;
CREATE TRIGGER trg_user_preferences_updated_at
  BEFORE UPDATE ON user_preferences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Messages (inbound & outbound WhatsApp history + idempotency)
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  whatsapp_message_id TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL DEFAULT 'inbound'
    CHECK (direction IN ('inbound', 'outbound')),
  message_type TEXT NOT NULL,
  original_content TEXT,
  transcription TEXT,
  extracted_text TEXT,
  is_forwarded BOOLEAN NOT NULL DEFAULT FALSE,
  reply_to_whatsapp_id TEXT,
  media_id TEXT,
  media_mime_type TEXT,
  processing_status TEXT NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received', 'queued', 'processing', 'processed', 'failed', 'ignored')),
  processing_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_user_created ON messages (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_wa_id ON messages (whatsapp_message_id);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages (processing_status)
  WHERE processing_status IN ('received', 'queued', 'failed');

-- 4. Reminders (source of truth; BullMQ executes scheduled jobs)
CREATE TABLE IF NOT EXISTS reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  due_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  recurrence_rule JSONB,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'cancelled', 'overdue', 'sent')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high')),
  advance_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (advance_minutes >= 0 AND advance_minutes <= 1440),
  source_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  bullmq_job_id TEXT,
  advance_job_id TEXT,
  last_triggered_at TIMESTAMPTZ,
  snoozed_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_reminders_user_status_due
  ON reminders (user_id, status, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_reminders_pending_due
  ON reminders (due_at ASC)
  WHERE status = 'pending';

DROP TRIGGER IF EXISTS trg_reminders_updated_at ON reminders;
CREATE TRIGGER trg_reminders_updated_at
  BEFORE UPDATE ON reminders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Notes (permanent memory with PostgreSQL full-text search)
CREATE TABLE IF NOT EXISTS notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  tags TEXT[] NOT NULL DEFAULT '{}',
  source_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(content, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(category, '')), 'C')
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notes_user_created ON notes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_search_vector ON notes USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_notes_tags ON notes USING GIN (tags);

DROP TRIGGER IF EXISTS trg_notes_updated_at ON notes;
CREATE TRIGGER trg_notes_updated_at
  BEFORE UPDATE ON notes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 6. Notification Logs (delivery tracking & duplicate prevention)
CREATE TABLE IF NOT EXISTS notification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reminder_id UUID REFERENCES reminders(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_kind TEXT NOT NULL DEFAULT 'due'
    CHECK (notification_kind IN ('due', 'advance', 'daily_summary', 'weekly_summary', 'proactive')),
  idempotency_key TEXT NOT NULL UNIQUE,
  delivery_mode TEXT NOT NULL DEFAULT 'freeform'
    CHECK (delivery_mode IN ('freeform', 'template')),
  template_name TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  whatsapp_message_id TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_logs_user ON notification_logs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_logs_reminder ON notification_logs (reminder_id);
CREATE INDEX IF NOT EXISTS idx_notification_logs_wa_msg ON notification_logs (whatsapp_message_id)
  WHERE whatsapp_message_id IS NOT NULL;

-- 7. Pending Actions (multi-turn clarifications & confirmations)
CREATE TABLE IF NOT EXISTS pending_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL
    CHECK (action_type IN ('clarification', 'forwarded_confirm', 'duplicate_reminder_confirm', 'delete_confirm')),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pending_actions_user_open
  ON pending_actions (user_id, created_at DESC)
  WHERE status = 'open';

-- 8. WhatsApp Templates (Meta approval tracking)
CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en_US',
  category TEXT NOT NULL DEFAULT 'UTILITY',
  approval_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED')),
  body_preview TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (name, language)
);

-- 9. Audit Logs (security & privacy actions like export/delete)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_created ON audit_logs (user_id, created_at DESC);

-- Row Level Security (Supabase best practice)
-- Backend connects via service role / postgres owner; RLS blocks unintended anon access.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
