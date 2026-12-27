import { query } from '../../database/client';
import {
  DocumentFileRecord,
  DocumentRecord,
  DocumentType,
  normalizePgDate,
} from './docvault.types';

export interface CreateDocumentInput {
  userId: string;
  title: string;
  docType: DocumentType;
  issuer?: string | null;
  documentNumberMasked?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  keyFacts?: Record<string, string>;
  extractedText?: string | null;
  summary?: string | null;
  filename?: string | null;
  mimeType: string;
  sizeBytes: number;
  whatsappMediaId?: string | null;
  fileData?: Buffer | null;
  sourceMessageId?: string | null;
}

const META_COLUMNS = `
  id, user_id, title, doc_type, issuer, document_number_masked,
  issue_date, expiry_date, key_facts, extracted_text, summary,
  filename, mime_type, size_bytes, whatsapp_media_id, source_message_id,
  expiry_reminder_ids, created_at, updated_at
`;

function mapRow(row: Record<string, unknown>): DocumentRecord {
  return {
    ...(row as unknown as DocumentRecord),
    issue_date: normalizePgDate(row.issue_date),
    expiry_date: normalizePgDate(row.expiry_date),
    key_facts: (row.key_facts as Record<string, string>) ?? {},
    expiry_reminder_ids: (row.expiry_reminder_ids as string[]) ?? [],
  };
}

export class DocVaultRepository {
  async create(input: CreateDocumentInput): Promise<DocumentRecord> {
    const res = await query<Record<string, unknown>>(
      `INSERT INTO public.documents (
         user_id, title, doc_type, issuer, document_number_masked,
         issue_date, expiry_date, key_facts, extracted_text, summary,
         filename, mime_type, size_bytes, whatsapp_media_id, file_data,
         source_message_id
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING ${META_COLUMNS}`,
      [
        input.userId,
        input.title,
        input.docType,
        input.issuer ?? null,
        input.documentNumberMasked ?? null,
        input.issueDate ?? null,
        input.expiryDate ?? null,
        JSON.stringify(input.keyFacts ?? {}),
        input.extractedText ?? null,
        input.summary ?? null,
        input.filename ?? null,
        input.mimeType,
        input.sizeBytes,
        input.whatsappMediaId ?? null,
        input.fileData ?? null,
        input.sourceMessageId ?? null,
      ]
    );
    return mapRow(res.rows[0]);
  }

  async setExpiryReminderIds(documentId: string, userId: string, reminderIds: string[]): Promise<void> {
    await query(
      `UPDATE public.documents
       SET expiry_reminder_ids = $3::uuid[], updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [documentId, userId, reminderIds]
    );
  }

  async listByUser(userId: string, limit = 50): Promise<DocumentRecord[]> {
    const res = await query<Record<string, unknown>>(
      `SELECT ${META_COLUMNS}
       FROM public.documents
       WHERE user_id = $1
       ORDER BY
         CASE WHEN expiry_date IS NOT NULL THEN 0 ELSE 1 END,
         expiry_date ASC NULLS LAST,
         created_at DESC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows.map(mapRow);
  }

  async search(userId: string, searchQuery: string, limit = 10): Promise<DocumentRecord[]> {
    const cleaned = searchQuery.trim();
    if (!cleaned) {
      return this.listByUser(userId, limit);
    }

    // Tokenize multi-word queries ("Abhay Singh resume") so partial matches on
    // title/filename/doc_type/issuer/summary still hit accurately!
    const tokens = cleaned
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9\u0900-\u097f]/gi, ''))
      .filter((t) => t.length >= 2)
      .slice(0, 6);

    const patterns = tokens.length > 0 ? tokens.map((t) => `%${t}%`) : [`%${cleaned}%`];

    const res = await query<Record<string, unknown>>(
      `SELECT ${META_COLUMNS},
         ts_rank(search_vector, plainto_tsquery('simple', $2)) AS fts_rank,
         (
           SELECT count(*)::int FROM unnest($3::text[]) AS p
           WHERE
             title ILIKE p
             OR COALESCE(filename, '') ILIKE p
             OR doc_type ILIKE p
             OR COALESCE(issuer, '') ILIKE p
             OR COALESCE(summary, '') ILIKE p
             OR COALESCE(extracted_text, '') ILIKE p
         ) AS token_hits
       FROM public.documents
       WHERE user_id = $1
         AND (
           search_vector @@ plainto_tsquery('simple', $2)
           OR EXISTS (
             SELECT 1 FROM unnest($3::text[]) AS p
             WHERE
               title ILIKE p
               OR COALESCE(filename, '') ILIKE p
               OR doc_type ILIKE p
               OR COALESCE(issuer, '') ILIKE p
               OR COALESCE(summary, '') ILIKE p
               OR COALESCE(extracted_text, '') ILIKE p
           )
         )
       ORDER BY token_hits DESC, fts_rank DESC, created_at DESC
       LIMIT $4`,
      [userId, cleaned, patterns, limit]
    );
    return res.rows.map(mapRow);
  }

  async findByIdForUser(documentId: string, userId: string): Promise<DocumentRecord | null> {
    const res = await query<Record<string, unknown>>(
      `SELECT ${META_COLUMNS} FROM public.documents WHERE id = $1 AND user_id = $2`,
      [documentId, userId]
    );
    return res.rows[0] ? mapRow(res.rows[0]) : null;
  }

  async getFileForUser(documentId: string, userId: string): Promise<DocumentFileRecord | null> {
    const res = await query<DocumentFileRecord>(
      `SELECT id, user_id, filename, mime_type, size_bytes, file_data
       FROM public.documents
       WHERE id = $1 AND user_id = $2`,
      [documentId, userId]
    );
    return res.rows[0] ?? null;
  }

  async deleteById(documentId: string, userId: string): Promise<DocumentRecord | null> {
    const res = await query<Record<string, unknown>>(
      `DELETE FROM public.documents
       WHERE id = $1 AND user_id = $2
       RETURNING ${META_COLUMNS}`,
      [documentId, userId]
    );
    return res.rows[0] ? mapRow(res.rows[0]) : null;
  }
}
