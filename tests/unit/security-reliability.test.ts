import { describe, expect, it, vi } from 'vitest';
import { NotificationService } from '../../src/modules/notifications/notification.service';
import { IncomingMessageProcessor } from '../../src/modules/messaging/incoming-message.processor';
import { TranscriptionService } from '../../src/modules/transcription/transcription.service';
import { MediaExtractionService } from '../../src/modules/transcription/media-extraction.service';
import { timingSafeEqualSecret, isValidUuid } from '../../src/utils/sanitization';
import { UserRecord, ReminderRecord } from '../../src/shared/types';

describe('Security & Reliability Hardening', () => {
  it('fails closed outside 24h window when template is missing or unapproved', async () => {
    const user: UserRecord = {
      id: 'u1',
      whatsapp_user_id: '919876543210',
      display_name: 'Test',
      timezone: 'Asia/Kolkata',
      preferred_language: 'en',
      last_inbound_at: new Date(Date.now() - 30 * 3600 * 1000), // expired 24h window
      created_at: new Date(),
      updated_at: new Date(),
    };
    const reminder: ReminderRecord = {
      id: 'r1',
      user_id: 'u1',
      title: 'Pay bill',
      description: null,
      due_at: new Date(Date.now() + 60000),
      timezone: 'Asia/Kolkata',
      recurrence_rule: null,
      status: 'pending',
      priority: 'normal',
      advance_minutes: 0,
      source_message_id: null,
      bullmq_job_id: null,
      advance_job_id: null,
      last_triggered_at: null,
      snoozed_until: null,
      created_at: new Date(),
      updated_at: new Date(),
      completed_at: null,
    };

    const sendTemplate = vi.fn();
    const markSkipped = vi.fn().mockResolvedValue(undefined);
    const service = new NotificationService(
      { sendTemplate, sendText: vi.fn(), sendInteractiveButtons: vi.fn() } as never,
      {
        claimIdempotencySlot: vi.fn().mockResolvedValue({ claimed: true, log: { id: 'log-1' } }),
        getTemplateStatus: vi.fn().mockResolvedValue(null), // NOT registered/approved
        markSkipped,
        markSent: vi.fn(),
        markFailed: vi.fn(),
      } as never,
      { insertIdempotent: vi.fn() } as never
    );

    const outcome = await service.deliverReminder({
      user,
      reminder,
      kind: 'due',
      scheduledForIso: reminder.due_at.toISOString(),
    });

    expect(outcome.status).toBe('skipped');
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(markSkipped).toHaveBeenCalledTimes(1);
  });

  it('uses constant-time comparison and strict UUID validation', () => {
    expect(timingSafeEqualSecret('secret-abc', 'secret-abc')).toBe(true);
    expect(timingSafeEqualSecret('secret-abc', 'secret-abcd')).toBe(false);
    expect(timingSafeEqualSecret('secret-abc', 'different')).toBe(false);

    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('reminder-1')).toBe(false);
    expect(isValidUuid("'; DROP TABLE reminders; --")).toBe(false);
  });

  it('rejects empty audio, unsupported audio format, and malformed PDFs', async () => {
    const tr = new TranscriptionService({ apiKey: 'sk-test-fake-key-for-validation' });
    await expect(tr.transcribeBuffer(Buffer.alloc(0), 'audio/ogg')).rejects.toThrow(/empty/i);
    await expect(tr.transcribeBuffer(Buffer.from('abc'), 'video/avi')).rejects.toThrow(/unsupported/i);

    const media = new MediaExtractionService({ apiKey: 'sk-test-fake-key-for-validation' });
    await expect(
      media.extractTextFromDocument(Buffer.from('not-a-pdf'), 'application/pdf', 'fake.pdf')
    ).rejects.toThrow(/PDF/i);
    expect(await media.extractTextFromDocument(Buffer.alloc(0), 'application/pdf')).toBe('');
  });

  it('refuses to auto-schedule low-confidence or past-dated reminders', async () => {
    const createReminder = vi.fn();
    const processor = new IncomingMessageProcessor({
      userRepo: {
        findById: vi.fn().mockResolvedValue({
          id: 'u1',
          whatsapp_user_id: '919876543210',
          timezone: 'Asia/Kolkata',
          preferred_language: 'en',
          last_inbound_at: new Date(),
        }),
      } as never,
      prefsRepo: {
        getOrCreate: vi.fn().mockResolvedValue({
          timezone: 'Asia/Kolkata',
          preferred_language: 'en',
          default_reminder_advance_minutes: 0,
          proactive_suggestions_enabled: true,
        }),
      } as never,
      messageRepo: {
        updateProcessingStatus: vi.fn().mockResolvedValue(undefined),
        findRecentByUser: vi.fn().mockResolvedValue([]),
      } as never,
      pendingActionRepo: {
        findOpenByUser: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'pa-1' }),
        resolve: vi.fn(),
      } as never,
      reminderRepo: { listByScope: vi.fn().mockResolvedValue([]) } as never,
      reminderService: { createReminder } as never,
      notesService: { listNotes: vi.fn().mockResolvedValue([]) } as never,
      proactiveService: { buildConflictNote: vi.fn() } as never,
      aiEngine: {
        analyzeMessage: vi
          .fn()
          .mockResolvedValueOnce({
            language: 'en',
            overall_confidence: 0.4,
            assistant_reply: null,
            actions: [
              {
                intent: 'CREATE_REMINDER',
                title: 'Uncertain task',
                description: null,
                due_at: new Date(Date.now() + 3600_000).toISOString(),
                timezone: 'Asia/Kolkata',
                recurrence: null,
                priority: 'normal',
                advance_minutes: null,
                snooze_minutes: null,
                repeat_until_reply: null,
                repeat_interval_minutes: null,
                ack_keyword: null,
                list_scope: null,
                search_query: null,
                target_reminder_id: null,
                target_note_id: null,
                note_category: null,
                note_tags: null,
                preference_update: null,
                confidence: 0.4, // below 0.7 threshold!
                needs_clarification: false,
                clarification_question: null,
                suggested_reply: null,
              },
            ],
          })
          .mockResolvedValueOnce({
            language: 'en',
            overall_confidence: 0.95,
            assistant_reply: null,
            actions: [
              {
                intent: 'CREATE_REMINDER',
                title: 'Past task',
                description: null,
                due_at: new Date(Date.now() - 3600_000).toISOString(), // 1 hour ago!
                timezone: 'Asia/Kolkata',
                recurrence: null,
                priority: 'normal',
                advance_minutes: null,
                snooze_minutes: null,
                repeat_until_reply: null,
                repeat_interval_minutes: null,
                ack_keyword: null,
                list_scope: null,
                search_query: null,
                target_reminder_id: null,
                target_note_id: null,
                note_category: null,
                note_tags: null,
                preference_update: null,
                confidence: 0.95,
                needs_clarification: false,
                clarification_question: null,
                suggested_reply: null,
              },
            ],
          }),
      },
      transcriptionService: {} as never,
      mediaExtractionService: {} as never,
      whatsappClient: { markAsRead: vi.fn().mockResolvedValue(undefined) } as never,
      notificationService: { sendReply: vi.fn().mockResolvedValue('wamid.1') } as never,
    });

    const r1 = await processor.process({
      messageRecordId: 'm1',
      userId: 'u1',
      message: {
        whatsappMessageId: 'w1',
        from: '919876543210',
        profileName: null,
        timestamp: new Date(),
        type: 'text',
        text: 'hmm maybe',
        caption: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFilename: null,
        isForwarded: false,
        isFrequentlyForwarded: false,
        replyToWhatsappMessageId: null,
        interactiveReplyId: null,
        interactiveReplyTitle: null,
      },
    });
    expect(r1.toLowerCase()).toContain('clarify');
    expect(createReminder).not.toHaveBeenCalled();

    const r2 = await processor.process({
      messageRecordId: 'm2',
      userId: 'u1',
      message: {
        whatsappMessageId: 'w2',
        from: '919876543210',
        profileName: null,
        timestamp: new Date(),
        type: 'text',
        text: 'remind me an hour ago',
        caption: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFilename: null,
        isForwarded: false,
        isFrequentlyForwarded: false,
        replyToWhatsappMessageId: null,
        interactiveReplyId: null,
        interactiveReplyTitle: null,
      },
    });
    expect(r2.toLowerCase()).toContain('already passed');
    expect(createReminder).not.toHaveBeenCalled();
  });
});
