import { DateTime } from 'luxon';
import { describe, expect, it, vi } from 'vitest';
import { IncomingMessageProcessor } from '../../src/modules/messaging/incoming-message.processor';
import { AIAnalysisResult } from '../../src/modules/ai/ai.schema';
import { ReminderRecord, UserRecord } from '../../src/shared/types';
import { NormalizedIncomingMessage } from '../../src/modules/whatsapp/whatsapp.types';

function makeBaseAction(overrides: Partial<AIAnalysisResult['actions'][number]>) {
  return {
    intent: 'CREATE_REMINDER' as const,
    title: null,
    description: null,
    due_at: null,
    timezone: 'Asia/Kolkata',
    recurrence: null,
    priority: 'normal' as const,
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
    confidence: 0.96,
    needs_clarification: false,
    clarification_question: null,
    suggested_reply: null,
    ...overrides,
  };
}

function makeInbound(overrides: Partial<NormalizedIncomingMessage>): NormalizedIncomingMessage {
  return {
    whatsappMessageId: `wamid.${Math.random().toString(36).slice(2)}`,
    from: '919876543210',
    profileName: 'Abhay',
    timestamp: new Date(),
    type: 'text',
    text: '',
    caption: null,
    mediaId: null,
    mediaMimeType: null,
    mediaFilename: null,
    isForwarded: false,
    isFrequentlyForwarded: false,
    replyToWhatsappMessageId: null,
    interactiveReplyId: null,
    interactiveReplyTitle: null,
    ...overrides,
  };
}

function createHarness(aiMock: (text: string) => Promise<AIAnalysisResult>) {
  const user: UserRecord = {
    id: 'user-1',
    whatsapp_user_id: '919876543210',
    display_name: 'Abhay',
    timezone: 'Asia/Kolkata',
    preferred_language: 'en',
    last_inbound_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
  };

  const sentReplies: string[] = [];
  const createdReminders: ReminderRecord[] = [];
  const createdNotes: Array<{ id: string; title: string; content: string; category: string }> = [];
  let openPending: { id: string; action_type: 'clarification' | 'forwarded_confirm'; payload: Record<string, unknown> } | null = null;

  const processor = new IncomingMessageProcessor({
    userRepo: {
      findById: vi.fn().mockResolvedValue(user),
    } as never,
    prefsRepo: {
      getOrCreate: vi.fn().mockResolvedValue({
        timezone: 'Asia/Kolkata',
        preferred_language: 'en',
        default_reminder_advance_minutes: 0,
        proactive_suggestions_enabled: true,
      }),
      update: vi.fn(),
    } as never,
    messageRepo: {
      updateProcessingStatus: vi.fn().mockResolvedValue(undefined),
      findRecentByUser: vi.fn().mockResolvedValue([]),
    } as never,
    pendingActionRepo: {
      findOpenByUser: vi.fn().mockImplementation(async () => openPending),
      create: vi.fn().mockImplementation(async (p) => {
        openPending = { id: 'pending-1', action_type: p.actionType, payload: p.payload };
        return openPending;
      }),
      resolve: vi.fn().mockImplementation(async () => {
        openPending = null;
      }),
    } as never,
    reminderRepo: {
      listByScope: vi.fn().mockImplementation(async () => createdReminders),
      search: vi.fn().mockImplementation(async () => createdReminders),
    } as never,
    reminderService: {
      createReminder: vi.fn().mockImplementation(async (p) => {
        const rec: ReminderRecord = {
          id: `rem-${createdReminders.length + 1}`,
          user_id: p.userId,
          title: p.title,
          description: p.description ?? null,
          due_at: p.dueAt,
          timezone: p.timezone,
          recurrence_rule: p.recurrenceRule ?? null,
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
        createdReminders.push(rec);
        return { reminder: rec, conflicts: [] };
      }),
      updateReminder: vi.fn(),
      deleteReminder: vi.fn(),
      completeReminder: vi.fn(),
      snoozeReminder: vi.fn(),
    } as never,
    notesService: {
      saveNote: vi.fn().mockImplementation(async (p) => {
        const note = { id: `note-${createdNotes.length + 1}`, title: p.title, content: p.content, category: p.category ?? 'general' };
        createdNotes.push(note);
        return note;
      }),
      searchNotes: vi.fn().mockImplementation(async () => createdNotes),
      listNotes: vi.fn().mockImplementation(async () => createdNotes),
      deleteNote: vi.fn(),
      clearAllNotes: vi.fn(),
    } as never,
    proactiveService: {
      buildConflictNote: vi.fn().mockReturnValue(null),
    } as never,
    aiEngine: {
      analyzeMessage: vi.fn().mockImplementation((text: string) => aiMock(text)),
    },
    transcriptionService: {
      transcribeBuffer: vi.fn().mockResolvedValue({
        text: 'Kal subah 8 baje assignment submit karna hai aur shaam 6 baje Rahul ko call karna hai',
        language: 'hi',
        lowConfidence: false,
      }),
    } as never,
    mediaExtractionService: {
      extractTextFromImage: vi.fn(),
      extractTextFromDocument: vi.fn(),
    } as never,
    whatsappClient: {
      markAsRead: vi.fn().mockResolvedValue(undefined),
      downloadMedia: vi.fn().mockResolvedValue({ buffer: Buffer.from('audio'), mimeType: 'audio/ogg', sizeBytes: 5 }),
    } as never,
    notificationService: {
      sendReply: vi.fn().mockImplementation(async (_user, text: string) => {
        sentReplies.push(text);
        return 'wamid.reply';
      }),
    } as never,
  });

  return { processor, sentReplies, createdReminders, createdNotes, getOpenPending: () => openPending };
}

describe('End-to-end conversation flows', () => {
  it('asks for clarification when time is missing and saves reminder after follow-up', async () => {
    let call = 0;
    const h = createHarness(async () => {
      call++;
      if (call === 1) {
        return {
          language: 'hinglish',
          overall_confidence: 0.9,
          assistant_reply: null,
          actions: [
            makeBaseAction({
              intent: 'CREATE_REMINDER',
              title: 'Call Rahul',
              due_at: null,
              needs_clarification: true,
              clarification_question: 'Sure! What time should I remind you to call Rahul?',
            }),
          ],
        };
      }
      return {
        language: 'en',
        overall_confidence: 0.98,
        assistant_reply: null,
        actions: [
          makeBaseAction({
            intent: 'CREATE_REMINDER',
            title: 'Call Rahul',
            due_at: DateTime.now().setZone('Asia/Kolkata').plus({ days: 1 }).set({ hour: 17, minute: 0, second: 0 }).toISO(),
          }),
        ],
      };
    });

    const r1 = await h.processor.process({
      messageRecordId: 'msg-1',
      userId: 'user-1',
      message: makeInbound({ text: 'Kal mujhe Rahul ko call karna hai' }),
    });
    expect(r1).toContain('What time');
    expect(h.createdReminders).toHaveLength(0);
    expect(h.getOpenPending()).not.toBeNull();

    const r2 = await h.processor.process({
      messageRecordId: 'msg-2',
      userId: 'user-1',
      message: makeInbound({ text: '5 PM' }),
    });
    expect(r2).toContain('Call Rahul');
    expect(h.createdReminders).toHaveLength(1);
    expect(h.getOpenPending()).toBeNull();
  });

  it('extracts and creates two reminders from a single voice note', async () => {
    const tomorrow = DateTime.now().setZone('Asia/Kolkata').plus({ days: 1 });
    const h = createHarness(async () => ({
      language: 'hinglish',
      overall_confidence: 0.95,
      assistant_reply: null,
      actions: [
        makeBaseAction({
          intent: 'CREATE_REMINDER',
          title: 'Submit assignment',
          due_at: tomorrow.set({ hour: 8, minute: 0, second: 0 }).toISO(),
        }),
        makeBaseAction({
          intent: 'CREATE_REMINDER',
          title: 'Call Rahul',
          due_at: tomorrow.set({ hour: 18, minute: 0, second: 0 }).toISO(),
        }),
      ],
    }));

    const reply = await h.processor.process({
      messageRecordId: 'msg-voice',
      userId: 'user-1',
      message: makeInbound({
        type: 'audio',
        mediaId: 'media-1',
        mediaMimeType: 'audio/ogg; codecs=opus',
      }),
    });

    expect(h.createdReminders).toHaveLength(2);
    expect(reply).toContain('Submit assignment');
    expect(reply).toContain('Call Rahul');
  });

  it('asks for confirmation before saving a forwarded deadline message', async () => {
    const h = createHarness(async () => ({
      language: 'en',
      overall_confidence: 0.93,
      assistant_reply: null,
      actions: [
        makeBaseAction({
          intent: 'CREATE_REMINDER',
          title: 'Assignment submission deadline',
          due_at: '2026-12-28T09:00:00+05:30',
          needs_clarification: true,
          clarification_question:
            'This looks like an assignment deadline. Should I remind you on 28 December?',
        }),
      ],
    }));

    const reply = await h.processor.process({
      messageRecordId: 'msg-fwd',
      userId: 'user-1',
      message: makeInbound({
        text: 'Assignment submission deadline: 28 December.',
        isForwarded: true,
      }),
    });

    expect(reply).toContain('Should I remind you');
    expect(h.createdReminders).toHaveLength(0);
    expect(h.getOpenPending()?.action_type).toBe('forwarded_confirm');
  });
});
