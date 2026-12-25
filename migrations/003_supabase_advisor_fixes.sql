-- Recordar: Supabase Security & Performance Advisor Fixes
-- Fixes mutable search_path on set_updated_at() and adds covering indexes
-- for source_message_id foreign keys.

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_reminders_source_message_id
  ON public.reminders (source_message_id)
  WHERE source_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notes_source_message_id
  ON public.notes (source_message_id)
  WHERE source_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pending_actions_source_message_id
  ON public.pending_actions (source_message_id)
  WHERE source_message_id IS NOT NULL;
