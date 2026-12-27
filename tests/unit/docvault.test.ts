import { describe, expect, it, vi } from 'vitest';
import {
  getExpiryStatus,
  maskDocumentNumber,
} from '../../src/modules/docvault/docvault.types';
import {
  signVaultToken,
  verifyVaultToken,
} from '../../src/modules/docvault/docvault.token';
import { DocVaultExtractor } from '../../src/modules/docvault/docvault.extractor';
import { DocVaultService } from '../../src/modules/docvault/docvault.service';

vi.mock('../../src/database/audit', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

describe('DocVault', () => {
  it('masks sensitive document numbers keeping only last 4 chars', () => {
    expect(maskDocumentNumber('POL-9876543210')).toBe('••••••••3210');
    expect(maskDocumentNumber('1234')).toBe('••••');
    expect(maskDocumentNumber(null)).toBeNull();
  });

  it('computes accurate expiry states in Asia/Kolkata', () => {
    const now = new Date('2026-12-27T10:00:00+05:30');
    expect(getExpiryStatus('2026-12-20', 'Asia/Kolkata', now).state).toBe('expired');
    expect(getExpiryStatus('2026-12-30', 'Asia/Kolkata', now).state).toBe('urgent');
    expect(getExpiryStatus('2027-01-15', 'Asia/Kolkata', now).state).toBe('soon');
    expect(getExpiryStatus('2027-06-01', 'Asia/Kolkata', now).state).toBe('valid');
    expect(getExpiryStatus(null, 'Asia/Kolkata', now).state).toBe('none');
  });

  it('signs and verifies short-lived scoped vault tokens and rejects tampering/expiry', () => {
    const tok = signVaultToken({ userId: 'u1', scope: 'file', docId: 'd1', ttlSeconds: 60 });
    const verified = verifyVaultToken(tok);
    expect(verified).toMatchObject({ uid: 'u1', scope: 'file', docId: 'd1' });

    expect(verifyVaultToken(tok + 'x')).toBeNull();

    const expired = signVaultToken({ userId: 'u1', scope: 'vault', ttlSeconds: -5 });
    expect(verifyVaultToken(expired)).toBeNull();
  });

  it('detects DocVault save intent keywords in captions', () => {
    expect(DocVaultExtractor.hasExplicitSaveKeyword('save this bike insurance')).toBe(true);
    expect(DocVaultExtractor.hasExplicitSaveKeyword('AC warranty card')).toBe(true);
    expect(DocVaultExtractor.hasExplicitSaveKeyword('hello friend')).toBe(false);
  });

  it('auto-schedules 30/7/1-day expiry reminders on document save and cancels them on delete', async () => {
    const createdReminders: string[] = [];
    const deletedReminders: string[] = [];

    const service = new DocVaultService(
      {
        create: vi.fn().mockImplementation(async (input) => ({
          id: 'doc-1',
          user_id: input.userId,
          title: input.title,
          doc_type: input.docType,
          issuer: input.issuer,
          document_number_masked: input.documentNumberMasked,
          issue_date: input.issueDate,
          expiry_date: input.expiryDate,
          key_facts: input.keyFacts,
          extracted_text: input.extractedText,
          summary: input.summary,
          filename: input.filename,
          mime_type: input.mimeType,
          size_bytes: input.sizeBytes,
          whatsapp_media_id: input.whatsappMediaId,
          source_message_id: input.sourceMessageId,
          expiry_reminder_ids: [],
          created_at: new Date(),
          updated_at: new Date(),
        })),
        setExpiryReminderIds: vi.fn().mockResolvedValue(undefined),
        deleteById: vi.fn().mockResolvedValue({
          id: 'doc-1',
          title: 'Bike Insurance',
          expiry_reminder_ids: ['rem-1', 'rem-2', 'rem-3'],
        }),
      } as never,
      {
        extractMetadata: vi.fn().mockResolvedValue({
          is_saveable_document: true,
          title: 'Bike Insurance',
          doc_type: 'insurance',
          issuer: 'HDFC ERGO',
          document_number: 'POL-9988776655',
          issue_date: '2026-06-01',
          expiry_date: '2027-06-01',
          summary: 'Two-wheeler comprehensive insurance',
          key_facts: { Vehicle: 'DL01AB1234' },
        }),
      } as never,
      {
        createReminder: vi.fn().mockImplementation(async () => {
          const id = `rem-${createdReminders.length + 1}`;
          createdReminders.push(id);
          return { reminder: { id }, conflicts: [] };
        }),
        deleteReminder: vi.fn().mockImplementation(async (id: string) => {
          deletedReminders.push(id);
          return { id };
        }),
      } as never
    );

    const saved = await service.saveDocument({
      userId: 'u1',
      timezone: 'Asia/Kolkata',
      ocrText: 'HDFC ERGO Policy POL-9988776655 valid till 2027-06-01',
      mimeType: 'application/pdf',
      fileBuffer: Buffer.from('%PDF-1.4 fake'),
    });

    expect(saved.scheduledAlertDays).toEqual([30, 7, 1]);
    expect(createdReminders).toHaveLength(3);
    expect(saved.document.document_number_masked).toBe('••••••••6655');
    expect(saved.fileUrl).toContain('/vault/files/doc-1?token=');
    expect(saved.vaultUrl).toContain('/vault?token=');

    await service.deleteDocument('doc-1', 'u1');
    expect(deletedReminders).toEqual(['rem-1', 'rem-2', 'rem-3']);
  });

  it('skips OCR and saves exact custom-named PDF verbatim when user says save as / raw / no ocr', async () => {
    expect(DocVaultExtractor.shouldSkipOcr('save as Physics Notes')).toBe(true);
    expect(DocVaultExtractor.shouldSkipOcr('save it as a resume')).toBe(true);
    expect(DocVaultExtractor.shouldSkipOcr('save this pdf raw no ocr')).toBe(true);
    expect(DocVaultExtractor.shouldSkipOcr('keep as it is Resume 2026')).toBe(true);
    expect(DocVaultExtractor.shouldSkipOcr('save bike insurance')).toBe(false);

    expect(DocVaultExtractor.extractCustomSaveTitle('save as Physics Notes', 'scan.pdf')).toBe('Physics Notes');
    expect(DocVaultExtractor.extractCustomSaveTitle('Save it as a resume', 'Abhay_Singh_Resume.pdf')).toBe('resume');
    expect(DocVaultExtractor.extractCustomSaveTitle('save that pdf as Abhay Singh Resume', 'doc.pdf')).toBe('Abhay Singh Resume');
    expect(DocVaultExtractor.extractCustomSaveTitle('save raw no ocr Resume 2026', 'doc.pdf')).toBe('Resume 2026');

    const extractSpy = vi.fn();
    let createdPayload: Record<string, unknown> = {};
    const service = new DocVaultService(
      {
        create: vi.fn().mockImplementation(async (input) => {
          createdPayload = input;
          return {
            id: 'doc-raw',
            ...input,
            created_at: new Date(),
            updated_at: new Date(),
          };
        }),
        setExpiryReminderIds: vi.fn(),
      } as never,
      { extractMetadata: extractSpy } as never,
      { createReminder: vi.fn(), deleteReminder: vi.fn() } as never
    );

    const rawPdf = Buffer.from('%PDF-1.4 verbatim bytes');
    const saved = await service.saveDocument({
      userId: 'u1',
      timezone: 'Asia/Kolkata',
      ocrText: '',
      caption: 'save as Physics Notes',
      filename: 'IMG_001.pdf',
      mimeType: 'application/pdf',
      fileBuffer: rawPdf,
      skipOcr: true,
    });

    expect(extractSpy).not.toHaveBeenCalled();
    expect(saved.document.title).toBe('Physics Notes');
    expect(saved.document.filename).toBe('Physics Notes.pdf');
    expect(createdPayload.fileData).toEqual(rawPdf);
    expect(createdPayload.extractedText).toBeNull();
  });
});
