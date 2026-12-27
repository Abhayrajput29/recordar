-- Recordar DocVault: Personal Document & Expiry Tracker
-- Stores extracted metadata, masked document numbers, optional binary bytes (<= 5 MB),
-- full-text search index, and links to auto-scheduled 30/7/1-day expiry reminders.

CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'other'
    CHECK (doc_type IN (
      'insurance', 'rc', 'passport', 'license', 'id_card',
      'warranty', 'prescription', 'receipt', 'ticket',
      'certificate', 'contract', 'other'
    )),
  issuer TEXT,
  document_number_masked TEXT,
  issue_date DATE,
  expiry_date DATE,
  key_facts JSONB NOT NULL DEFAULT '{}'::jsonb,
  extracted_text TEXT,
  summary TEXT,
  filename TEXT,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0 AND size_bytes <= 5242880),
  whatsapp_media_id TEXT,
  file_data BYTEA,
  source_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  expiry_reminder_ids UUID[] NOT NULL DEFAULT '{}',
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(doc_type, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(issuer, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(summary, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(extracted_text, '')), 'C')
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_user_created
  ON public.documents (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_documents_user_expiry
  ON public.documents (user_id, expiry_date ASC)
  WHERE expiry_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_documents_search_vector
  ON public.documents USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_documents_source_message_id
  ON public.documents (source_message_id)
  WHERE source_message_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_documents_updated_at ON public.documents;
CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deny_public_all ON public.documents;
CREATE POLICY deny_public_all ON public.documents
  FOR ALL USING (FALSE) WITH CHECK (FALSE);
