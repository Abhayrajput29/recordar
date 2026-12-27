import { DateTime } from 'luxon';
import { loadConfig } from '../../config/env';
import { writeAuditLog } from '../../database/audit';
import { ReminderService } from '../reminders/reminder.service';
import { DocVaultExtractor } from './docvault.extractor';
import { DocVaultRepository } from './docvault.repository';
import { signVaultToken } from './docvault.token';
import {
  docTypeEmoji,
  DocumentFileRecord,
  DocumentRecord,
  getExpiryStatus,
  maskDocumentNumber,
  MAX_DOCVAULT_BYTES,
} from './docvault.types';

export class DocVaultService {
  constructor(
    private readonly repo: DocVaultRepository,
    private readonly extractor: DocVaultExtractor,
    private readonly reminderService: ReminderService
  ) {}

  buildVaultUrl(userId: string, ttlSeconds = 3600): string {
    const base = (loadConfig().APP_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const token = signVaultToken({ userId, scope: 'vault', ttlSeconds });
    return `${base}/vault?token=${encodeURIComponent(token)}`;
  }

  buildFileUrl(userId: string, docId: string, ttlSeconds = 900): string {
    const base = (loadConfig().APP_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const token = signVaultToken({ userId, scope: 'file', docId, ttlSeconds });
    return `${base}/vault/files/${encodeURIComponent(docId)}?token=${encodeURIComponent(token)}`;
  }

  /**
   * Saves a document into DocVault, masks sensitive document numbers, and
   * automatically schedules 30 / 7 / 1 day expiry reminders via BullMQ.
   */
  async saveDocument(params: {
    userId: string;
    timezone: string;
    ocrText: string;
    caption?: string | null;
    filename?: string | null;
    mimeType: string;
    fileBuffer?: Buffer | null;
    whatsappMediaId?: string | null;
    sourceMessageId?: string | null;
    skipOcr?: boolean;
  }): Promise<{
    document: DocumentRecord;
    scheduledAlertDays: number[];
    fileUrl: string | null;
    vaultUrl: string;
  }> {
    const customTitle = DocVaultExtractor.extractCustomSaveTitle(
      params.caption,
      params.filename
    );

    const meta = params.skipOcr
      ? {
          is_saveable_document: true,
          title: customTitle || params.filename || 'Saved File',
          doc_type: 'other' as const,
          issuer: null,
          document_number: null,
          issue_date: null,
          expiry_date: null,
          summary: null,
          key_facts: {},
        }
      : await this.extractor.extractMetadata({
          ocrText: params.ocrText,
          caption: params.caption,
          filename: params.filename,
        });

    // Preserve user's exact custom name if they wrote "save as <name>"
    const finalTitle = customTitle && /\b(save|store|keep)\s+.*\b(as|named|called)\b/i.test(params.caption ?? '')
      ? customTitle
      : meta.title;

    // Derive a clean download filename keeping the original extension
    let finalFilename = params.filename ?? null;
    if (finalTitle && params.filename && params.filename.includes('.') && params.skipOcr) {
      const ext = params.filename.slice(params.filename.lastIndexOf('.'));
      const safeStem = finalTitle.replace(/[^a-zA-Z0-9._ -]/g, '').trim().slice(0, 80);
      if (safeStem && !safeStem.toLowerCase().endsWith(ext.toLowerCase())) {
        finalFilename = `${safeStem}${ext}`;
      }
    }

    const canStoreBinary =
      params.fileBuffer &&
      params.fileBuffer.byteLength > 0 &&
      params.fileBuffer.byteLength <= MAX_DOCVAULT_BYTES;

    const doc = await this.repo.create({
      userId: params.userId,
      title: finalTitle,
      docType: meta.doc_type,
      issuer: meta.issuer,
      documentNumberMasked: maskDocumentNumber(meta.document_number),
      issueDate: meta.issue_date,
      expiryDate: meta.expiry_date,
      keyFacts: meta.key_facts,
      extractedText: params.skipOcr ? null : params.ocrText.slice(0, 4000) || null,
      summary: meta.summary,
      filename: finalFilename,
      mimeType: params.mimeType,
      sizeBytes: canStoreBinary ? params.fileBuffer!.byteLength : 0,
      whatsappMediaId: params.whatsappMediaId ?? null,
      fileData: canStoreBinary ? params.fileBuffer! : null,
      sourceMessageId: params.sourceMessageId ?? null,
    });

    // Auto-schedule 30 / 7 / 1 day expiry alerts at 9:00 AM user local time
    const scheduledAlertDays: number[] = [];
    const reminderIds: string[] = [];

    if (doc.expiry_date) {
      const expLocal = DateTime.fromISO(doc.expiry_date, { zone: params.timezone }).set({
        hour: 9,
        minute: 0,
        second: 0,
      });
      const nowMs = Date.now();

      for (const daysBefore of [30, 7, 1]) {
        const trigger = expLocal.minus({ days: daysBefore });
        if (trigger.isValid && trigger.toMillis() > nowMs + 60_000) {
          const { reminder } = await this.reminderService.createReminder({
            userId: params.userId,
            title: `${doc.title} expires in ${daysBefore} day${daysBefore === 1 ? '' : 's'}`,
            description: doc.issuer
              ? `Issuer: ${doc.issuer}${doc.document_number_masked ? ` • No: ${doc.document_number_masked}` : ''}`
              : undefined,
            dueAt: trigger.toJSDate(),
            timezone: params.timezone,
            priority: daysBefore <= 7 ? 'high' : 'normal',
            sourceMessageId: params.sourceMessageId ?? null,
          });
          reminderIds.push(reminder.id);
          scheduledAlertDays.push(daysBefore);
        }
      }

      if (reminderIds.length > 0) {
        await this.repo.setExpiryReminderIds(doc.id, params.userId, reminderIds);
      }
    }

    await writeAuditLog({
      userId: params.userId,
      action: 'docvault.save',
      resourceType: 'document',
      resourceId: doc.id,
      metadata: { docType: doc.doc_type, hasExpiry: Boolean(doc.expiry_date), alerts: scheduledAlertDays },
    });

    return {
      document: { ...doc, expiry_reminder_ids: reminderIds },
      scheduledAlertDays,
      fileUrl: canStoreBinary ? this.buildFileUrl(params.userId, doc.id) : null,
      vaultUrl: this.buildVaultUrl(params.userId),
    };
  }

  async listDocuments(userId: string): Promise<DocumentRecord[]> {
    return this.repo.listByUser(userId, 50);
  }

  async searchDocuments(userId: string, queryText: string): Promise<DocumentRecord[]> {
    return this.repo.search(userId, queryText, 10);
  }

  async getFileForUser(documentId: string, userId: string): Promise<DocumentFileRecord | null> {
    return this.repo.getFileForUser(documentId, userId);
  }

  async deleteDocument(documentId: string, userId: string): Promise<DocumentRecord | null> {
    const deleted = await this.repo.deleteById(documentId, userId);
    if (!deleted) return null;

    // Cancel any linked expiry reminders automatically
    for (const remId of deleted.expiry_reminder_ids ?? []) {
      await this.reminderService.deleteReminder(remId, userId).catch(() => undefined);
    }

    await writeAuditLog({
      userId,
      action: 'docvault.delete',
      resourceType: 'document',
      resourceId: documentId,
    });

    return deleted;
  }

  formatSavedReply(params: {
    document: DocumentRecord;
    scheduledAlertDays: number[];
    fileUrl: string | null;
    vaultUrl: string;
    timezone: string;
  }): string {
    const { document: d, scheduledAlertDays, vaultUrl, timezone } = params;
    const lines: string[] = [`${docTypeEmoji(d.doc_type)} Saved to *DocVault*: *${d.title}*`];

    const details: string[] = [`Type: ${d.doc_type}`];
    if (d.issuer) details.push(`Issuer: ${d.issuer}`);
    if (d.document_number_masked) details.push(`No: ${d.document_number_masked}`);
    lines.push(details.join(' • '));

    if (d.expiry_date) {
      const st = getExpiryStatus(d.expiry_date, timezone);
      lines.push(`Expiry: *${d.expiry_date}* (${st.label})`);
      if (scheduledAlertDays.length > 0) {
        lines.push(`Auto-alerts set: *${scheduledAlertDays.join(', ')} day(s) before* at 9:00 AM`);
      }
    }

    lines.push(`\nOpen vault (1h link): ${vaultUrl}`);
    return lines.join('\n');
  }
}
