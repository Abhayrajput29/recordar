import { DateTime } from 'luxon';

export const DOC_TYPES = [
  'insurance',
  'rc',
  'passport',
  'license',
  'id_card',
  'warranty',
  'prescription',
  'receipt',
  'ticket',
  'certificate',
  'contract',
  'other',
] as const;

export type DocumentType = (typeof DOC_TYPES)[number];

export const MAX_DOCVAULT_BYTES = 5 * 1024 * 1024; // 5 MB

export interface DocumentRecord {
  id: string;
  user_id: string;
  title: string;
  doc_type: DocumentType;
  issuer: string | null;
  document_number_masked: string | null;
  issue_date: string | null; // YYYY-MM-DD
  expiry_date: string | null; // YYYY-MM-DD
  key_facts: Record<string, string>;
  extracted_text: string | null;
  summary: string | null;
  filename: string | null;
  mime_type: string;
  size_bytes: number;
  whatsapp_media_id: string | null;
  source_message_id: string | null;
  expiry_reminder_ids: string[];
  created_at: Date;
  updated_at: Date;
}

export interface DocumentFileRecord {
  id: string;
  user_id: string;
  filename: string | null;
  mime_type: string;
  size_bytes: number;
  file_data: Buffer | null;
}

/**
 * Masks sensitive document numbers so only the last 4 characters are stored or shown.
 */
export function maskDocumentNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, '').trim();
  if (!cleaned) return null;
  if (cleaned.length <= 4) return '•'.repeat(cleaned.length);
  return `${'•'.repeat(Math.min(8, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

export function normalizePgDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return DateTime.fromJSDate(val).toFormat('yyyy-LL-dd');
  }
  const s = String(val).trim();
  const match = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

export function getExpiryStatus(
  expiryDate: string | null,
  timezone = 'Asia/Kolkata',
  now: Date = new Date()
): { state: 'none' | 'expired' | 'urgent' | 'soon' | 'valid'; daysLeft: number | null; label: string } {
  const normalized = normalizePgDate(expiryDate);
  if (!normalized) {
    return { state: 'none', daysLeft: null, label: 'No expiry' };
  }
  const today = DateTime.fromJSDate(now).setZone(timezone).startOf('day');
  const exp = DateTime.fromISO(normalized, { zone: timezone }).startOf('day');
  if (!exp.isValid) {
    return { state: 'none', daysLeft: null, label: 'No expiry' };
  }
  const daysLeft = Math.round(exp.diff(today, 'days').days);
  if (daysLeft < 0) return { state: 'expired', daysLeft, label: `Expired ${Math.abs(daysLeft)}d ago` };
  if (daysLeft === 0) return { state: 'urgent', daysLeft, label: 'Expires today' };
  if (daysLeft <= 7) return { state: 'urgent', daysLeft, label: `Expires in ${daysLeft}d` };
  if (daysLeft <= 30) return { state: 'soon', daysLeft, label: `Expires in ${daysLeft}d` };
  return { state: 'valid', daysLeft, label: `Valid (${daysLeft}d left)` };
}

export function docTypeEmoji(docType: DocumentType): string {
  switch (docType) {
    case 'insurance': return '🛡️';
    case 'rc': return '🚗';
    case 'passport': return '🛂';
    case 'license': return '🪪';
    case 'id_card': return '🆔';
    case 'warranty': return '🧾';
    case 'prescription': return '💊';
    case 'receipt': return '🧾';
    case 'ticket': return '🎫';
    case 'certificate': return '🎓';
    case 'contract': return '📑';
    default: return '📄';
  }
}
