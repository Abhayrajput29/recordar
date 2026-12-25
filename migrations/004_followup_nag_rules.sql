-- Recordar: Persistent "Repeat Until Reply" (Alarm / Nag) Support
-- Hard-capped by max_nag_attempts (default 15) to prevent runaway loops.

ALTER TABLE public.reminders
  ADD COLUMN IF NOT EXISTS repeat_until_reply BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS repeat_interval_minutes INTEGER
    CHECK (repeat_interval_minutes IS NULL OR repeat_interval_minutes BETWEEN 1 AND 120),
  ADD COLUMN IF NOT EXISTS ack_keyword TEXT,
  ADD COLUMN IF NOT EXISTS nag_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_nag_attempts INTEGER NOT NULL DEFAULT 15
    CHECK (max_nag_attempts BETWEEN 1 AND 60);

CREATE INDEX IF NOT EXISTS idx_reminders_active_nag
  ON public.reminders (user_id, nag_attempts)
  WHERE status = 'pending' AND repeat_until_reply = TRUE AND nag_attempts > 0;
