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
    expense: null,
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

  it('saves a captionless PDF verbatim on follow-up "Save it as a resume" and sends it back on search', async () => {
    const rawPdf = Buffer.from('%PDF-1.4 Abhay resume bytes');
    const savedDocs: Array<{
      id: string;
      title: string;
      filename: string;
      mime_type: string;
      size_bytes: number;
      doc_type: string;
      expiry_date: string | null;
      issuer: string | null;
      document_number_masked: string | null;
      file_data: Buffer;
    }> = [];

    const saveDocument = vi.fn().mockImplementation(async (input) => {
      const title = input.caption.replace(/^save as\s+/i, '');
      const doc = {
        id: 'doc-resume-1',
        title,
        filename: `${title}.pdf`,
        mime_type: input.mimeType,
        size_bytes: input.fileBuffer.byteLength,
        doc_type: 'other',
        expiry_date: null,
        issuer: null,
        document_number_masked: null,
        file_data: input.fileBuffer,
      };
      savedDocs.push(doc);
      return {
        document: doc,
        scheduledAlertDays: [],
        fileUrl: 'https://example.com/vault/files/doc-resume-1',
        vaultUrl: 'https://example.com/vault',
      };
    });

    const uploadMedia = vi.fn().mockResolvedValue('uploaded-media-99');
    const sendDocument = vi.fn().mockResolvedValue('wamid.doc-reply');
    let openPending: { id: string; action_type: 'clarification' | 'forwarded_confirm'; payload: Record<string, unknown> } | null = null;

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

    const processor = new IncomingMessageProcessor({
      userRepo: { findById: vi.fn().mockResolvedValue(user) } as never,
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
        findLatestInboundMedia: vi.fn().mockResolvedValue(null),
      } as never,
      pendingActionRepo: {
        findOpenByUser: vi.fn().mockImplementation(async () => openPending),
        create: vi.fn().mockImplementation(async (p) => {
          openPending = { id: 'pending-doc-1', action_type: p.actionType, payload: p.payload };
          return openPending;
        }),
        resolve: vi.fn().mockImplementation(async () => {
          openPending = null;
        }),
      } as never,
      reminderRepo: {
        listByScope: vi.fn().mockResolvedValue([]),
        search: vi.fn().mockResolvedValue([]),
      } as never,
      reminderService: {} as never,
      notesService: { listNotes: vi.fn().mockResolvedValue([]) } as never,
      proactiveService: { buildConflictNote: vi.fn().mockReturnValue(null) } as never,
      aiEngine: {
        analyzeMessage: vi.fn().mockResolvedValue({
          language: 'en',
          overall_confidence: 0.96,
          assistant_reply: null,
          actions: [
            makeBaseAction({
              intent: 'SEARCH_DOCUMENTS',
              search_query: 'Abhay Singh resume',
            }),
          ],
        }),
      },
      transcriptionService: {} as never,
      mediaExtractionService: {
        extractTextFromImage: vi.fn(),
        extractTextFromDocument: vi.fn().mockResolvedValue(''),
      } as never,
      docVaultService: {
        saveDocument,
        formatSavedReply: vi.fn().mockImplementation(({ document }) => `Saved "${document.title}" verbatim`),
        searchDocuments: vi.fn().mockImplementation(async (_uid, q: string) =>
          savedDocs.filter((d) => q.toLowerCase().includes(d.title.toLowerCase()))
        ),
        getFileForUser: vi.fn().mockImplementation(async (id: string) => savedDocs.find((d) => d.id === id) ?? null),
        buildFileUrl: vi.fn().mockReturnValue('https://example.com/vault/files/doc-resume-1'),
        buildVaultUrl: vi.fn().mockReturnValue('https://example.com/vault'),
      } as never,
      whatsappClient: {
        markAsRead: vi.fn().mockResolvedValue(undefined),
        downloadMedia: vi.fn().mockResolvedValue({
          buffer: rawPdf,
          mimeType: 'application/pdf',
          sizeBytes: rawPdf.byteLength,
        }),
        uploadMedia,
        sendDocument,
        sendImage: vi.fn(),
      } as never,
      notificationService: {
        sendReply: vi.fn().mockResolvedValue('wamid.reply'),
      } as never,
    });

    // Turn 1: captionless PDF
    const r1 = await processor.process({
      messageRecordId: 'msg-pdf-1',
      userId: 'user-1',
      message: makeInbound({
        type: 'document',
        mediaId: 'meta-media-pdf-1',
        mediaMimeType: 'application/pdf',
        mediaFilename: 'Abhay_Singh_Resume.pdf',
        caption: null,
      }),
    });
    expect(r1).toContain('save as <name>');
    expect(openPending?.payload).toMatchObject({
      intent: 'SAVE_DOCUMENT',
      mediaId: 'meta-media-pdf-1',
    });

    // Turn 2: follow-up "Save it as a resume"
    const r2 = await processor.process({
      messageRecordId: 'msg-pdf-2',
      userId: 'user-1',
      message: makeInbound({ text: 'Save it as a resume' }),
    });
    expect(saveDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        skipOcr: true,
        caption: 'save as resume',
        fileBuffer: rawPdf,
        whatsappMediaId: 'meta-media-pdf-1',
      })
    );
    expect(openPending).toBeNull();
    expect(r2).toContain('Saved "resume" verbatim');

    // Turn 3: ask for "Send me abhay Singh resume"
    const r3 = await processor.process({
      messageRecordId: 'msg-pdf-3',
      userId: 'user-1',
      message: makeInbound({ text: 'Send me abhay Singh resume' }),
    });
    expect(uploadMedia).toHaveBeenCalledWith(rawPdf, 'application/pdf', 'resume.pdf');
    expect(sendDocument).toHaveBeenCalledWith(
      '919876543210',
      'uploaded-media-99',
      'resume.pdf',
      expect.any(Object)
    );
    expect(r3).toContain('Sent above as the original file');
  });

  it('logs expenses, sets budgets, summarizes spending, and deletes last expense', async () => {
    const logEntry = vi.fn().mockResolvedValue({
      entry: {
        id: 'exp-1',
        amount: 450,
        currency: 'INR',
        entry_type: 'expense',
        category: 'food',
        description: 'Lunch',
        merchant: 'Swiggy',
        payment_method: 'upi',
      },
      alerts: [],
      monthTotalSpent: 450,
    });
    const setBudget = vi.fn().mockResolvedValue({
      id: 'bud-1',
      category: 'total',
      monthly_limit: 15000,
      currency: 'INR',
    });
    const formatSummaryReply = vi.fn().mockResolvedValue('📊 *Expense Summary — This Month*\nTotal spent: *₹450*');
    const deleteExpense = vi.fn().mockResolvedValue({
      id: 'exp-1',
      amount: 450,
      currency: 'INR',
      description: 'Lunch',
    });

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

    const actions = [
      makeBaseAction({
        intent: 'LOG_EXPENSE',
        expense: {
          amount: 450,
          currency: 'INR',
          entry_type: 'expense',
          category: 'food',
          budget_category: null,
          description: 'Lunch',
          merchant: 'Swiggy',
          payment_method: 'upi',
          spent_at: null,
          scope: null,
        },
      }),
      makeBaseAction({
        intent: 'SET_BUDGET',
        expense: {
          amount: 15000,
          currency: 'INR',
          entry_type: null,
          category: null,
          budget_category: 'total',
          description: null,
          merchant: null,
          payment_method: null,
          spent_at: null,
          scope: null,
        },
      }),
      makeBaseAction({
        intent: 'EXPENSE_SUMMARY',
        expense: {
          amount: null,
          currency: null,
          entry_type: null,
          category: null,
          budget_category: null,
          description: null,
          merchant: null,
          payment_method: null,
          spent_at: null,
          scope: 'month',
        },
      }),
      makeBaseAction({
        intent: 'DELETE_EXPENSE',
        search_query: 'last',
      }),
    ];

    let idx = 0;
    const processor = new IncomingMessageProcessor({
      userRepo: { findById: vi.fn().mockResolvedValue(user) } as never,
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
        findOpenByUser: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        resolve: vi.fn(),
      } as never,
      reminderRepo: {
        listByScope: vi.fn().mockResolvedValue([]),
        search: vi.fn().mockResolvedValue([]),
      } as never,
      reminderService: {} as never,
      notesService: { listNotes: vi.fn().mockResolvedValue([]) } as never,
      proactiveService: { buildConflictNote: vi.fn().mockReturnValue(null) } as never,
      aiEngine: {
        analyzeMessage: vi.fn().mockImplementation(async () => ({
          language: 'en',
          overall_confidence: 0.97,
          assistant_reply: null,
          actions: [actions[idx++]],
        })),
      },
      transcriptionService: {} as never,
      mediaExtractionService: {} as never,
      expenseService: {
        logEntry,
        formatLoggedReply: vi.fn().mockReturnValue('🍽️ Logged *₹450* — Lunch [food • UPI]'),
        formatListReply: vi.fn(),
        formatSummaryReply,
        setBudget,
        deleteExpense,
      } as never,
      whatsappClient: { markAsRead: vi.fn().mockResolvedValue(undefined) } as never,
      notificationService: { sendReply: vi.fn().mockResolvedValue('wamid.reply') } as never,
    });

    const r1 = await processor.process({
      messageRecordId: 'm1',
      userId: 'user-1',
      message: makeInbound({ text: 'Paid 450 for lunch on Swiggy via UPI' }),
    });
    expect(r1).toContain('₹450');
    expect(logEntry).toHaveBeenCalledWith(expect.objectContaining({ amount: 450, category: 'food', paymentMethod: 'upi' }));

    const r2 = await processor.process({
      messageRecordId: 'm2',
      userId: 'user-1',
      message: makeInbound({ text: 'Set my monthly budget to 15000' }),
    });
    expect(r2).toContain('₹15,000');
    expect(setBudget).toHaveBeenCalledWith(expect.objectContaining({ category: 'total', monthlyLimit: 15000 }));

    const r3 = await processor.process({
      messageRecordId: 'm3',
      userId: 'user-1',
      message: makeInbound({ text: 'How much did I spend this month?' }),
    });
    expect(r3).toContain('Expense Summary');

    const r4 = await processor.process({
      messageRecordId: 'm4',
      userId: 'user-1',
      message: makeInbound({ text: 'Delete last expense' }),
    });
    expect(r4).toContain('Deleted expense');
    expect(deleteExpense).toHaveBeenCalledWith({ userId: 'user-1', searchQuery: 'last' });
  });
});
