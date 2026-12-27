import { DateTime } from 'luxon';
import { loadConfig } from '../../config/env';
import { logger } from '../../config/logger';
import { isValidUuid } from '../../utils/sanitization';
import {
  RecurrenceRule,
  ReminderRecord,
  SupportedLanguage,
  UserRecord,
} from '../../shared/types';
import { AIIntentEngine } from '../ai/ai.engine';
import { ExtractedAction } from '../ai/ai.schema';
import { MessageRepository } from '../messaging/message.repository';
import { PendingActionRepository } from '../messaging/pending-action.repository';
import { NotesService } from '../notes/notes.service';
import { NotificationService } from '../notifications/notification.service';
import { PreferencesRepository } from '../preferences/preferences.repository';
import { ProactiveService } from '../proactive/proactive.service';
import { formatRecurrenceSummary } from '../recurrence/recurrence.service';
import { formatFriendlyDateTime } from '../reminders/date-formatter';
import { ReminderRepository } from '../reminders/reminder.repository';
import { ReminderService } from '../reminders/reminder.service';
import { MediaExtractionService } from '../transcription/media-extraction.service';
import { TranscriptionService } from '../transcription/transcription.service';
import { UserRepository } from '../users/user.repository';
import { WhatsAppClient } from '../whatsapp/whatsapp.client';
import { NormalizedIncomingMessage } from '../whatsapp/whatsapp.types';
import { DocVaultService } from '../docvault/docvault.service';
import { DocVaultExtractor } from '../docvault/docvault.extractor';
import { docTypeEmoji, getExpiryStatus } from '../docvault/docvault.types';
import { ExpenseService } from '../expenses/expenses.service';
import { formatMoney } from '../expenses/expenses.types';

export interface IncomingProcessorDeps {
  userRepo: UserRepository;
  prefsRepo: PreferencesRepository;
  messageRepo: MessageRepository;
  pendingActionRepo: PendingActionRepository;
  reminderRepo: ReminderRepository;
  reminderService: ReminderService;
  notesService: NotesService;
  proactiveService: ProactiveService;
  aiEngine: AIIntentEngine;
  transcriptionService: TranscriptionService;
  mediaExtractionService: MediaExtractionService;
  whatsappClient: WhatsAppClient;
  notificationService: NotificationService;
  docVaultService?: DocVaultService;
  expenseService?: ExpenseService;
}

export class IncomingMessageProcessor {
  constructor(private readonly deps: IncomingProcessorDeps) {}

  async process(params: {
    messageRecordId: string;
    userId: string;
    message: NormalizedIncomingMessage;
  }): Promise<string> {
    const { messageRecordId, userId, message } = params;

    const user = await this.deps.userRepo.findById(userId);
    if (!user) {
      throw new Error(`User ${userId} not found`);
    }

    await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processing');
    await this.deps.whatsappClient.markAsRead(message.whatsappMessageId);

    try {
      // Handle interactive button replies directly (fast path, deterministic)
      if (message.interactiveReplyId) {
        const reply = await this.handleInteractiveReply(user, message.interactiveReplyId);
        if (reply) {
          await this.deps.notificationService.sendReply(user, reply, {
            replyToMessageId: message.whatsappMessageId,
          });
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed');
          return reply;
        }
      }

      // Extract text depending on message type (text / voice / image / document)
      let contentText = message.text ?? message.caption ?? '';
      let sourceKind: 'text' | 'voice' | 'image_ocr' | 'document_ocr' = 'text';
      let transcriptionText: string | undefined;
      let extractedDocText: string | undefined;

      if (message.type === 'audio' && message.mediaId) {
        sourceKind = 'voice';
        const media = await this.deps.whatsappClient.downloadMedia(message.mediaId);
        const transcription = await this.deps.transcriptionService.transcribeBuffer(
          media.buffer,
          message.mediaMimeType ?? media.mimeType,
          message.whatsappMessageId
        );

        transcriptionText = transcription.text;
        if (transcription.lowConfidence || !transcription.text.trim()) {
          const askRepeat =
            user.preferred_language === 'hi'
              ? 'माफ़ कीजिए, वॉइस नोट साफ़ सुनाई नहीं दिया। कृपया दोबारा बोलकर या लिखकर भेज दें।'
              : user.preferred_language === 'hinglish'
              ? 'Sorry, voice note clearly samajh nahi aaya. Ek baar repeat ya type kar doge?'
              : "Sorry, I couldn't hear that voice note clearly. Could you repeat it or type the details?";
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
            transcription: transcriptionText,
          });
          await this.deps.notificationService.sendReply(user, askRepeat, {
            replyToMessageId: message.whatsappMessageId,
          });
          return askRepeat;
        }
        contentText = transcription.text;
      } else if (message.type === 'image' && message.mediaId) {
        sourceKind = 'image_ocr';
        const media = await this.deps.whatsappClient.downloadMedia(message.mediaId);
        const skipOcr =
          Boolean(this.deps.docVaultService) &&
          DocVaultExtractor.shouldSkipOcr(message.caption);

        // Save exact raw image verbatim WITHOUT running OCR when user asks ("save as ...", "raw", "no ocr", "as it is")
        if (this.deps.docVaultService && skipOcr) {
          const saved = await this.deps.docVaultService.saveDocument({
            userId: user.id,
            timezone: user.timezone,
            ocrText: '',
            caption: message.caption,
            filename: message.mediaFilename ?? `image-${Date.now()}.jpg`,
            mimeType: message.mediaMimeType ?? media.mimeType,
            fileBuffer: media.buffer,
            whatsappMediaId: message.mediaId,
            sourceMessageId: messageRecordId,
            skipOcr: true,
          });
          const vaultReply = this.deps.docVaultService.formatSavedReply({
            ...saved,
            timezone: user.timezone,
          });
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed');
          await this.deps.notificationService.sendReply(user, vaultReply, {
            replyToMessageId: message.whatsappMessageId,
          });
          return vaultReply;
        }

        const ocr = await this.deps.mediaExtractionService.extractTextFromImage(
          media.buffer,
          message.mediaMimeType ?? media.mimeType
        );
        extractedDocText = ocr;
        contentText = [message.caption, ocr].filter(Boolean).join('\n').trim();

        // Auto-save to DocVault when user explicitly asks via caption
        if (
          this.deps.docVaultService &&
          DocVaultExtractor.hasExplicitSaveKeyword(message.caption)
        ) {
          const saved = await this.deps.docVaultService.saveDocument({
            userId: user.id,
            timezone: user.timezone,
            ocrText: ocr,
            caption: message.caption,
            filename: message.mediaFilename ?? `doc-${Date.now()}.jpg`,
            mimeType: message.mediaMimeType ?? media.mimeType,
            fileBuffer: media.buffer,
            whatsappMediaId: message.mediaId,
            sourceMessageId: messageRecordId,
          });
          const vaultReply = this.deps.docVaultService.formatSavedReply({
            ...saved,
            timezone: user.timezone,
          });
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
            extractedText: extractedDocText,
          });
          await this.deps.notificationService.sendReply(user, vaultReply, {
            replyToMessageId: message.whatsappMessageId,
          });
          return vaultReply;
        }

        if (!message.caption && this.deps.docVaultService) {
          await this.deps.pendingActionRepo.create({
            userId: user.id,
            sourceMessageId: messageRecordId,
            actionType: 'clarification',
            payload: {
              intent: 'SAVE_DOCUMENT',
              mediaId: message.mediaId,
              mimeType: message.mediaMimeType ?? media.mimeType,
              filename: message.mediaFilename ?? `image-${Date.now()}.jpg`,
              sourceMessageId: messageRecordId,
            },
            ttlMinutes: 60,
          });
          const askReply = `Got your image! Reply *"save as <name>"* to store the exact original image in DocVault, or tell me what you'd like to do with it.`;
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
            extractedText: extractedDocText,
          });
          await this.deps.notificationService.sendReply(user, askReply, {
            replyToMessageId: message.whatsappMessageId,
          });
          return askReply;
        }

        if (!contentText) {
          const reply = "I couldn't find readable text in that image. Should I save a note about it if you share a caption?";
          await this.deps.notificationService.sendReply(user, reply, {
            replyToMessageId: message.whatsappMessageId,
          });
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed');
          return reply;
        }
      } else if (message.type === 'document' && message.mediaId) {
        sourceKind = 'document_ocr';
        const media = await this.deps.whatsappClient.downloadMedia(message.mediaId);
        const skipOcr =
          Boolean(this.deps.docVaultService) &&
          DocVaultExtractor.shouldSkipOcr(message.caption);

        // Save exact raw file verbatim (PDF, DOCX, XLSX, etc.) WITHOUT running OCR/text parsing
        if (this.deps.docVaultService && skipOcr) {
          const saved = await this.deps.docVaultService.saveDocument({
            userId: user.id,
            timezone: user.timezone,
            ocrText: '',
            caption: message.caption,
            filename: message.mediaFilename ?? `document-${Date.now()}.pdf`,
            mimeType: message.mediaMimeType ?? media.mimeType,
            fileBuffer: media.buffer,
            whatsappMediaId: message.mediaId,
            sourceMessageId: messageRecordId,
            skipOcr: true,
          });
          const vaultReply = this.deps.docVaultService.formatSavedReply({
            ...saved,
            timezone: user.timezone,
          });
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed');
          await this.deps.notificationService.sendReply(user, vaultReply, {
            replyToMessageId: message.whatsappMessageId,
          });
          return vaultReply;
        }

        const wantsSave =
          Boolean(this.deps.docVaultService) &&
          (DocVaultExtractor.hasExplicitSaveKeyword(message.caption) ||
            DocVaultExtractor.hasExplicitSaveKeyword(message.mediaFilename));

        let parsed = '';
        try {
          parsed = await this.deps.mediaExtractionService.extractTextFromDocument(
            media.buffer,
            message.mediaMimeType ?? media.mimeType,
            message.mediaFilename
          );
        } catch (err) {
          // If user asked to save the file, preserve raw bytes verbatim even when text extraction fails
          if (!wantsSave) throw err;
          logger.warn({ err, filename: message.mediaFilename }, 'Saving raw document after text extraction failed');
        }

        extractedDocText = parsed || undefined;
        contentText = [message.caption, parsed].filter(Boolean).join('\n').trim();

        // Auto-save PDF/documents to DocVault when caption asks or filename looks like a document
        if (this.deps.docVaultService && wantsSave) {
          const saved = await this.deps.docVaultService.saveDocument({
            userId: user.id,
            timezone: user.timezone,
            ocrText: parsed,
            caption: message.caption,
            filename: message.mediaFilename ?? `document-${Date.now()}.pdf`,
            mimeType: message.mediaMimeType ?? media.mimeType,
            fileBuffer: media.buffer,
            whatsappMediaId: message.mediaId,
            sourceMessageId: messageRecordId,
            skipOcr: !parsed.trim(),
          });
          const vaultReply = this.deps.docVaultService.formatSavedReply({
            ...saved,
            timezone: user.timezone,
          });
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
            extractedText: extractedDocText,
          });
          await this.deps.notificationService.sendReply(user, vaultReply, {
            replyToMessageId: message.whatsappMessageId,
          });
          return vaultReply;
        }

        if (!message.caption && this.deps.docVaultService) {
          const displayName = message.mediaFilename ?? 'your document';
          await this.deps.pendingActionRepo.create({
            userId: user.id,
            sourceMessageId: messageRecordId,
            actionType: 'clarification',
            payload: {
              intent: 'SAVE_DOCUMENT',
              mediaId: message.mediaId,
              mimeType: message.mediaMimeType ?? media.mimeType,
              filename: message.mediaFilename ?? `document-${Date.now()}.pdf`,
              sourceMessageId: messageRecordId,
            },
            ttlMinutes: 60,
          });
          const askReply = `Got *${displayName}*! Reply *"save as <name>"* to store the exact original file in DocVault (no OCR), or tell me what to do with it.`;
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
            extractedText: extractedDocText,
          });
          await this.deps.notificationService.sendReply(user, askReply, {
            replyToMessageId: message.whatsappMessageId,
          });
          return askReply;
        }

        if (!contentText) {
          const reply =
            "I couldn't extract text from that document format yet. Try sending a PDF, text file, or forwarding the key text.";
          await this.deps.notificationService.sendReply(user, reply, {
            replyToMessageId: message.whatsappMessageId,
          });
          await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed');
          return reply;
        }
      } else if (message.type === 'unsupported') {
        const reply =
          'I can understand text messages, voice notes, forwarded messages, images with text, and PDF/text documents.';
        await this.deps.notificationService.sendReply(user, reply, {
          replyToMessageId: message.whatsappMessageId,
        });
        await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'ignored');
        return reply;
      }

      if (!contentText.trim()) {
        await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'ignored');
        return '';
      }

      // Fast path: auto-stop any active repeating ("nag until reply") alarm on matching reply
      const ackReply = await this.tryAcknowledgeActiveNag(user, contentText);
      if (ackReply) {
        await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
          transcription: transcriptionText,
          extractedText: extractedDocText,
        });
        await this.deps.notificationService.sendReply(user, ackReply, {
          replyToMessageId: message.whatsappMessageId,
        });
        return ackReply;
      }

      // Gather rich context for AI intent understanding
      const [prefs, recentMessages, activeReminders, recentNotes, openPending] =
        await Promise.all([
          this.deps.prefsRepo.getOrCreate(user.id, {
            timezone: user.timezone,
            preferredLanguage: user.preferred_language,
          }),
          this.deps.messageRepo.findRecentByUser(user.id, 10),
          this.deps.reminderRepo.listByScope(user.id, user.timezone, 'all', 20),
          this.deps.notesService.listNotes(user.id),
          this.deps.pendingActionRepo.findOpenByUser(user.id),
        ]);

      // Deterministic fast path: if user just sent a captionless PDF/image and replies "save as <name>" / "save it as a resume"
      const pendingDocPayload = openPending?.payload as
        | { intent?: string; mediaId?: string; mimeType?: string; filename?: string; sourceMessageId?: string }
        | undefined;
      if (
        this.deps.docVaultService &&
        pendingDocPayload?.intent === 'SAVE_DOCUMENT' &&
        pendingDocPayload.mediaId &&
        /^\s*(?:please\s+)?(?:save|store|keep|name|rename|upload|call)\b/i.test(contentText)
      ) {
        const directTitle = DocVaultExtractor.extractCustomSaveTitle(
          contentText,
          pendingDocPayload.filename
        );
        const savedReply = await this.executeAction({
          action: {
            intent: 'SAVE_DOCUMENT',
            title: directTitle,
            description: null,
            due_at: null,
            timezone: prefs.timezone,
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
            expense: null,
            confidence: 1,
            needs_clarification: false,
            clarification_question: null,
            suggested_reply: null,
          },
          user,
          prefs,
          language: prefs.preferred_language,
          messageRecordId,
          rawText: contentText,
          isForwarded: message.isForwarded,
          openPending,
        });
        await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
          transcription: transcriptionText,
          extractedText: extractedDocText,
        });
        await this.deps.notificationService.sendReply(user, savedReply, {
          replyToMessageId: message.whatsappMessageId,
        });
        return savedReply;
      }

      const analysis = await this.deps.aiEngine.analyzeMessage(contentText, {
        nowIso: DateTime.now().setZone(prefs.timezone).toISO() ?? new Date().toISOString(),
        timezone: prefs.timezone,
        preferredLanguage: prefs.preferred_language,
        preferences: prefs,
        recentMessages: recentMessages.map((m) => ({
          direction: m.direction,
          content: m.transcription ?? m.extracted_text ?? m.original_content ?? '',
          createdAt: new Date(m.created_at).toISOString(),
        })),
        activeReminders: activeReminders.map((r) => ({
          id: r.id,
          title: r.title,
          due_at: r.due_at,
          status: r.status,
          recurrence_rule: r.recurrence_rule,
        })),
        recentNotes: recentNotes.slice(0, 10).map((n) => ({
          id: n.id,
          title: n.title,
          category: n.category,
          content: n.content,
        })),
        openPendingAction: openPending,
        isForwarded: message.isForwarded,
        sourceKind,
      });

      const responseLanguage: SupportedLanguage = analysis.language ?? prefs.preferred_language;
      const replyLines: string[] = [];

      for (const action of analysis.actions) {
        const outcome = await this.executeAction({
          action,
          user,
          prefs,
          language: responseLanguage,
          messageRecordId,
          rawText: contentText,
          isForwarded: message.isForwarded,
          openPending,
        });
        if (outcome) {
          replyLines.push(outcome);
        }
      }

      const finalReply =
        replyLines.join('\n\n').trim() ||
        analysis.assistant_reply ||
        'Got it! Let me know if you need anything else.';

      await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'processed', {
        transcription: transcriptionText,
        extractedText: extractedDocText,
      });

      await this.deps.notificationService.sendReply(user, finalReply, {
        replyToMessageId: message.whatsappMessageId,
      });

      return finalReply;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error({ err, messageRecordId, userId }, 'Failed to process incoming message');
      await this.deps.messageRepo.updateProcessingStatus(messageRecordId, 'failed', {
        error: errMsg,
      });
      throw err;
    }
  }

  private async handleInteractiveReply(
    user: UserRecord,
    replyId: string
  ): Promise<string | null> {
    if (replyId.startsWith('done:')) {
      const reminderId = replyId.slice('done:'.length);
      const completed = await this.deps.reminderService.completeReminder(reminderId, user.id);
      return completed
        ? `Done! Marked "${completed.title}" as completed.`
        : "I couldn't find that reminder.";
    }
    if (replyId.startsWith('snooze15:')) {
      const reminderId = replyId.slice('snooze15:'.length);
      const snoozed = await this.deps.reminderService.snoozeReminder(reminderId, user.id, 15);
      return snoozed
        ? `Snoozed "${snoozed.title}" for 15 minutes.`
        : "I couldn't find that reminder.";
    }
    if (replyId.startsWith('snooze60:')) {
      const reminderId = replyId.slice('snooze60:'.length);
      const snoozed = await this.deps.reminderService.snoozeReminder(reminderId, user.id, 60);
      return snoozed
        ? `Snoozed "${snoozed.title}" for 1 hour.`
        : "I couldn't find that reminder.";
    }
    return null;
  }

  private async executeAction(params: {
    action: ExtractedAction;
    user: UserRecord;
    prefs: {
      timezone: string;
      preferred_language: SupportedLanguage;
      default_reminder_advance_minutes: number;
      proactive_suggestions_enabled: boolean;
    };
    language: SupportedLanguage;
    messageRecordId: string;
    rawText: string;
    isForwarded: boolean;
    openPending: Awaited<ReturnType<PendingActionRepository['findOpenByUser']>>;
  }): Promise<string> {
    const { action, user, prefs, language, messageRecordId, rawText, isForwarded, openPending } =
      params;

    // Handle confirmation/decline of an open pending action
    if (action.intent === 'DECLINE_PENDING' && openPending) {
      await this.deps.pendingActionRepo.resolve(openPending.id);
      return 'Okay, skipped it.';
    }

    if (action.intent === 'CONFIRM_PENDING' && openPending) {
      await this.deps.pendingActionRepo.resolve(openPending.id);
      const payload = openPending.payload as {
        intent?: string;
        title?: string;
        due_at?: string;
        content?: string;
        category?: string;
        recurrence?: RecurrenceRule | null;
        mediaId?: string;
        mimeType?: string;
        filename?: string;
        sourceMessageId?: string;
      };
      if (payload.intent === 'SAVE_DOCUMENT' && payload.mediaId && this.deps.docVaultService) {
        const downloaded = await this.deps.whatsappClient.downloadMedia(payload.mediaId);
        const saved = await this.deps.docVaultService.saveDocument({
          userId: user.id,
          timezone: prefs.timezone,
          ocrText: '',
          caption: `save as ${payload.filename ?? 'Saved Document'}`,
          filename: payload.filename ?? 'document.pdf',
          mimeType: downloaded.mimeType || payload.mimeType || 'application/pdf',
          fileBuffer: downloaded.buffer,
          whatsappMediaId: payload.mediaId,
          sourceMessageId: payload.sourceMessageId ?? messageRecordId,
          skipOcr: true,
        });
        return this.deps.docVaultService.formatSavedReply({
          ...saved,
          timezone: prefs.timezone,
        });
      }
      if (payload.intent === 'CREATE_NOTE') {
        const note = await this.deps.notesService.saveNote({
          userId: user.id,
          title: payload.title ?? 'Saved note',
          content: payload.content ?? rawText,
          category: payload.category ?? 'general',
          sourceMessageId: messageRecordId,
        });
        return `Saved note: "${note.title}".`;
      }
      if (
        (payload.intent === 'CREATE_REMINDER' ||
          payload.intent === 'CREATE_RECURRING_REMINDER') &&
        payload.due_at
      ) {
        const dueDate = DateTime.fromISO(payload.due_at).toJSDate();
        const { reminder } = await this.deps.reminderService.createReminder({
          userId: user.id,
          title: payload.title ?? 'Reminder',
          dueAt: dueDate,
          timezone: prefs.timezone,
          recurrenceRule: payload.recurrence ?? null,
          advanceMinutes: prefs.default_reminder_advance_minutes,
          sourceMessageId: messageRecordId,
        });
        const when = formatFriendlyDateTime(dueDate, prefs.timezone, language);
        return `Done! I'll remind you ${when} to ${reminder.title}.`;
      }
      return 'Confirmed!';
    }

    // Confidence guard: never automatically mutate reminders based on low-confidence AI output
    const mutatingIntents = new Set([
      'CREATE_REMINDER',
      'CREATE_RECURRING_REMINDER',
      'UPDATE_REMINDER',
      'DELETE_REMINDER',
      'COMPLETE_REMINDER',
    ]);
    const minConfidence = loadConfig().AI_MIN_CONFIDENCE;
    const isLowConfidenceMutation =
      mutatingIntents.has(action.intent) && action.confidence < minConfidence;

    // Clarification required or missing/uncertain/low-confidence time
    if (
      action.needs_clarification ||
      action.intent === 'CLARIFICATION_REQUIRED' ||
      isLowConfidenceMutation
    ) {
      await this.deps.pendingActionRepo.create({
        userId: user.id,
        sourceMessageId: messageRecordId,
        actionType: isForwarded ? 'forwarded_confirm' : 'clarification',
        payload: {
          intent: action.intent,
          title: action.title ?? undefined,
          due_at: action.due_at ?? undefined,
          content: action.description ?? rawText,
          category: action.note_category ?? 'general',
          recurrence: action.recurrence ?? null,
          repeat_until_reply: action.repeat_until_reply ?? undefined,
          repeat_interval_minutes: action.repeat_interval_minutes ?? undefined,
          ack_keyword: action.ack_keyword ?? undefined,
        },
        ttlMinutes: 60,
      });

      return (
        action.clarification_question ??
        "Could you clarify the date and time for that so I don't schedule it wrong?"
      );
    }

    switch (action.intent) {
      case 'CREATE_REMINDER':
      case 'CREATE_RECURRING_REMINDER': {
        if (!action.due_at) {
          await this.deps.pendingActionRepo.create({
            userId: user.id,
            sourceMessageId: messageRecordId,
            actionType: 'clarification',
            payload: {
              intent: action.intent,
              title: action.title ?? rawText,
              recurrence: action.recurrence ?? null,
            },
          });
          return `Sure! What time should I remind you about "${action.title ?? 'that'}"?`;
        }

        const parsedDue = DateTime.fromISO(action.due_at);
        if (!parsedDue.isValid) {
          return 'I had trouble reading that exact time. Could you mention the date and time again?';
        }

        // Guard against silently scheduling a one-time reminder in the past
        if (
          action.intent === 'CREATE_REMINDER' &&
          !action.recurrence &&
          parsedDue.toMillis() < Date.now() - 2 * 60_000
        ) {
          await this.deps.pendingActionRepo.create({
            userId: user.id,
            sourceMessageId: messageRecordId,
            actionType: 'clarification',
            payload: {
              intent: action.intent,
              title: action.title ?? rawText,
            },
          });
          return `That time (${formatFriendlyDateTime(
            parsedDue.toJSDate(),
            action.timezone ?? prefs.timezone,
            language
          )}) looks like it has already passed. Did you mean a future date or time?`;
        }

        if (openPending) {
          await this.deps.pendingActionRepo.resolve(openPending.id);
        }

        const recurrenceRule: RecurrenceRule | null = action.recurrence
          ? {
              freq: action.recurrence.freq,
              interval: action.recurrence.interval,
              byWeekday: action.recurrence.byWeekday ?? undefined,
              byMonthDay: action.recurrence.byMonthDay ?? undefined,
              until: action.recurrence.until ?? undefined,
              count: action.recurrence.count ?? undefined,
              hour: action.recurrence.hour ?? parsedDue.setZone(prefs.timezone).hour,
              minute: action.recurrence.minute ?? parsedDue.setZone(prefs.timezone).minute,
            }
          : null;

        const repeatUntilReply = Boolean(action.repeat_until_reply);
        const repeatIntervalMinutes = repeatUntilReply
          ? Math.max(1, Math.min(120, action.repeat_interval_minutes ?? 2))
          : null;
        const ackKeyword = repeatUntilReply ? action.ack_keyword?.trim() || null : null;

        const { reminder, conflicts } = await this.deps.reminderService.createReminder({
          userId: user.id,
          title: action.title ?? 'Reminder',
          description: action.description,
          dueAt: parsedDue.toJSDate(),
          timezone: action.timezone ?? prefs.timezone,
          recurrenceRule,
          priority: action.priority ?? 'normal',
          advanceMinutes:
            action.advance_minutes ?? prefs.default_reminder_advance_minutes,
          sourceMessageId: messageRecordId,
          repeatUntilReply,
          repeatIntervalMinutes,
          ackKeyword,
        });

        const when = formatFriendlyDateTime(
          new Date(reminder.due_at),
          reminder.timezone,
          language
        );
        const recText = recurrenceRule
          ? ` (${formatRecurrenceSummary(recurrenceRule, language)})`
          : '';
        const nagText = repeatUntilReply
          ? ` — repeating every ${repeatIntervalMinutes} min until you reply${
              ackKeyword ? ` "${ackKeyword}"` : ''
            }`
          : '';
        const conflictNote = this.deps.proactiveService.buildConflictNote(
          conflicts,
          reminder.title,
          reminder.timezone,
          language,
          prefs
        );

        const baseConfirm = `Done! I'll remind you ${when}${recText}: ${reminder.title}${nagText}`;
        return conflictNote ? `${baseConfirm}\n${conflictNote}` : baseConfirm;
      }

      case 'LIST_REMINDERS': {
        const scope = action.list_scope ?? 'all';
        const items = await this.deps.reminderRepo.listByScope(
          user.id,
          prefs.timezone,
          scope,
          15
        );
        if (items.length === 0) {
          return scope === 'today'
            ? 'You have no pending reminders for today.'
            : 'You have no pending reminders right now.';
        }
        const header =
          scope === 'today'
            ? 'Here are your reminders for today:'
            : scope === 'tomorrow'
            ? 'Here are your reminders for tomorrow:'
            : scope === 'overdue'
            ? 'Here are your overdue reminders:'
            : 'Here are your upcoming reminders:';
        const lines = items.map((r: ReminderRecord, i: number) => {
          const when = formatFriendlyDateTime(new Date(r.due_at), r.timezone, language);
          return `${i + 1}. ${r.title} — ${when}`;
        });
        return `${header}\n${lines.join('\n')}`;
      }

      case 'SEARCH_REMINDERS': {
        const items = await this.deps.reminderRepo.search(
          user.id,
          action.search_query ?? action.title ?? ''
        );
        if (items.length === 0) {
          return `I couldn't find any reminders matching "${action.search_query ?? action.title}".`;
        }
        return items
          .map(
            (r, i) =>
              `${i + 1}. ${r.title} — ${formatFriendlyDateTime(
                new Date(r.due_at),
                r.timezone,
                language
              )}`
          )
          .join('\n');
      }

      case 'UPDATE_REMINDER': {
        const targetId = await this.resolveTargetReminderId(user.id, action);
        if (!targetId) {
          return "Which reminder should I update? Please mention the task name or time.";
        }
        const newDue = action.due_at ? DateTime.fromISO(action.due_at) : null;
        const updated = await this.deps.reminderService.updateReminder(targetId, user.id, {
          ...(action.title ? { title: action.title } : {}),
          ...(newDue && newDue.isValid ? { dueAt: newDue.toJSDate() } : {}),
        });
        if (!updated) return "I couldn't find that reminder.";
        const when = formatFriendlyDateTime(
          new Date(updated.due_at),
          updated.timezone,
          language
        );
        return `Updated! "${updated.title}" is now scheduled for ${when}.`;
      }

      case 'DELETE_REMINDER': {
        const targetId = await this.resolveTargetReminderId(user.id, action);
        if (!targetId) {
          return 'Which reminder should I delete? (You can also say "delete all reminders" or reply with a number.)';
        }
        const deleted = await this.deps.reminderService.deleteReminder(targetId, user.id);
        return deleted
          ? `Deleted reminder: "${deleted.title}".`
          : "I couldn't find that reminder.";
      }

      case 'CLEAR_REMINDERS': {
        const scope = action.list_scope ?? 'all';
        const count = await this.deps.reminderService.clearRemindersByScope(
          user.id,
          prefs.timezone,
          scope
        );
        if (count === 0) {
          return scope === 'all'
            ? 'You have no pending reminders to delete.'
            : `You have no pending reminders for ${scope}.`;
        }
        const label = scope === 'all' ? 'pending' : scope;
        return `Done! Deleted ${count} ${label} reminder${count === 1 ? '' : 's'}.`;
      }

      case 'COMPLETE_REMINDER': {
        const targetId = await this.resolveTargetReminderId(user.id, action);
        if (!targetId) {
          return 'Which reminder should I mark as completed?';
        }
        const completed = await this.deps.reminderService.completeReminder(targetId, user.id);
        return completed
          ? `Nice! Marked "${completed.title}" as completed.`
          : "I couldn't find that reminder.";
      }

      case 'SNOOZE_REMINDER': {
        const targetId = await this.resolveTargetReminderId(user.id, action);
        if (!targetId) {
          return 'Which reminder should I snooze?';
        }
        const mins = action.snooze_minutes ?? 15;
        const snoozed = await this.deps.reminderService.snoozeReminder(targetId, user.id, mins);
        return snoozed
          ? `Snoozed "${snoozed.title}" for ${mins} minutes.`
          : "I couldn't find that reminder.";
      }

      case 'CREATE_NOTE': {
        const note = await this.deps.notesService.saveNote({
          userId: user.id,
          title: action.title ?? 'Note',
          content: action.description ?? rawText,
          category: action.note_category ?? 'general',
          tags: action.note_tags ?? [],
          sourceMessageId: messageRecordId,
        });
        return `Saved to your notes: "${note.title}".`;
      }

      case 'SEARCH_NOTES': {
        const notes = await this.deps.notesService.searchNotes(
          user.id,
          action.search_query ?? action.title ?? rawText
        );
        if (notes.length === 0) {
          return "I couldn't find any saved notes matching that.";
        }
        return notes
          .slice(0, 5)
          .map((n, i) => `${i + 1}. *${n.title}*\n${n.content}`)
          .join('\n\n');
      }

      case 'LIST_NOTES': {
        const notes = await this.deps.notesService.listNotes(user.id);
        if (notes.length === 0) {
          return "You haven't saved any notes yet.";
        }
        return notes
          .slice(0, 10)
          .map((n, i) => `${i + 1}. ${n.title} (${n.category})`)
          .join('\n');
      }

      case 'DELETE_NOTE': {
        if (!isValidUuid(action.target_note_id)) {
          return 'Which note should I delete?';
        }
        const ok = await this.deps.notesService.deleteNote(action.target_note_id, user.id);
        return ok ? 'Note deleted.' : "I couldn't find that note.";
      }

      case 'CLEAR_NOTES': {
        const count = await this.deps.notesService.clearAllNotes(user.id);
        return count > 0
          ? `Cleared ${count} saved note${count === 1 ? '' : 's'}.`
          : 'You have no saved notes to clear.';
      }

      case 'EXPORT_DATA': {
        const [reminders, notes] = await Promise.all([
          this.deps.reminderRepo.listByScope(user.id, prefs.timezone, 'all', 100),
          this.deps.notesService.listNotes(user.id),
        ]);
        const summary = [
          `Your Recordar Data Export:`,
          `• Timezone: ${prefs.timezone}`,
          `• Language: ${prefs.preferred_language}`,
          `• Active Reminders: ${reminders.length}`,
          `• Saved Notes: ${notes.length}`,
        ];
        if (notes.length > 0) {
          summary.push('\nNotes:\n' + notes.map((n) => `- ${n.title}: ${n.content}`).join('\n'));
        }
        return summary.join('\n');
      }

      case 'UPDATE_PREFERENCE': {
        if (!action.preference_update) {
          return 'What setting would you like to update?';
        }
        const updated = await this.deps.prefsRepo.update(user.id, action.preference_update);
        return `Preferences updated! Language: ${updated.preferred_language}, Timezone: ${updated.timezone}, Daily summary: ${updated.daily_summary_enabled ? `on (${updated.daily_summary_time})` : 'off'}, Proactive suggestions: ${updated.proactive_suggestions_enabled ? 'on' : 'off'}.`;
      }

      case 'SAVE_DOCUMENT': {
        if (!this.deps.docVaultService) {
          return 'DocVault is not enabled yet.';
        }

        // Pull mediaId from open pending action first, or fall back to latest inbound file (60m)
        const pendingPayload = openPending?.payload as
          | { mediaId?: string; mimeType?: string; filename?: string; sourceMessageId?: string }
          | undefined;
        let mediaId = pendingPayload?.mediaId;
        let mimeType = pendingPayload?.mimeType ?? 'application/pdf';
        let filename = pendingPayload?.filename ?? null;
        let sourceMsgId = pendingPayload?.sourceMessageId ?? messageRecordId;

        if (!mediaId && typeof this.deps.messageRepo.findLatestInboundMedia === 'function') {
          const latest = await this.deps.messageRepo.findLatestInboundMedia(user.id);
          if (latest?.media_id) {
            mediaId = latest.media_id;
            mimeType = latest.media_mime_type ?? (latest.message_type === 'image' ? 'image/jpeg' : 'application/pdf');
            filename = latest.message_type === 'image' ? `image-${Date.now()}.jpg` : `document-${Date.now()}.pdf`;
            sourceMsgId = latest.id;
          }
        }

        if (!mediaId) {
          return 'Please send the PDF or image first, then reply *"save as <name>"* (or send it with caption *"save as <name>"*).';
        }

        const downloaded = await this.deps.whatsappClient.downloadMedia(mediaId);
        const requestedTitle =
          action.title?.trim() ||
          DocVaultExtractor.extractCustomSaveTitle(rawText, filename) ||
          filename ||
          'Saved Document';

        const saved = await this.deps.docVaultService.saveDocument({
          userId: user.id,
          timezone: prefs.timezone,
          ocrText: '',
          caption: `save as ${requestedTitle}`,
          filename: filename ?? (mimeType.startsWith('image/') ? 'image.jpg' : 'document.pdf'),
          mimeType: downloaded.mimeType || mimeType,
          fileBuffer: downloaded.buffer,
          whatsappMediaId: mediaId,
          sourceMessageId: sourceMsgId,
          skipOcr: true,
        });

        if (openPending) {
          await this.deps.pendingActionRepo.resolve(openPending.id);
        }

        return this.deps.docVaultService.formatSavedReply({
          ...saved,
          timezone: prefs.timezone,
        });
      }

      case 'LIST_DOCUMENTS':
      case 'OPEN_VAULT': {
        if (!this.deps.docVaultService) {
          return 'DocVault is not enabled yet.';
        }
        const docs = await this.deps.docVaultService.listDocuments(user.id);
        const vaultUrl = this.deps.docVaultService.buildVaultUrl(user.id);
        if (docs.length === 0) {
          return `Your *DocVault* is empty.\n\nSend any photo or PDF (insurance, RC, passport, warranty, prescription) with caption *"save"* to store it and auto-track expiry dates.\n\nOpen vault (1h link): ${vaultUrl}`;
        }
        const lines = docs.slice(0, 8).map((d, i) => {
          const st = getExpiryStatus(d.expiry_date, prefs.timezone);
          return `${i + 1}. ${docTypeEmoji(d.doc_type)} ${d.title}${d.expiry_date ? ` — ${st.label}` : ''}`;
        });
        return `Your *DocVault* (${docs.length} saved):\n${lines.join('\n')}\n\nOpen full vault (1h link): ${vaultUrl}`;
      }

      case 'SEARCH_DOCUMENTS': {
        if (!this.deps.docVaultService) {
          return 'DocVault is not enabled yet.';
        }
        const q = action.search_query ?? action.title ?? rawText;
        const docs = await this.deps.docVaultService.searchDocuments(user.id, q);
        if (docs.length === 0) {
          return `I couldn't find any saved document matching "${q}".`;
        }

        // Send the actual original file (PDF/image/etc.) right inside WhatsApp for the top match!
        const top = docs[0];
        let sentNativeFile = false;
        if (top.size_bytes > 0) {
          try {
            const fileRec = await this.deps.docVaultService.getFileForUser(top.id, user.id);
            if (fileRec?.file_data) {
              const filename = fileRec.filename || `${top.title.replace(/[^a-zA-Z0-9._ -]/g, '').trim() || 'document'}`;
              const mediaId = await this.deps.whatsappClient.uploadMedia(
                fileRec.file_data,
                fileRec.mime_type,
                filename
              );
              const caption = `${docTypeEmoji(top.doc_type)} ${top.title}${
                top.expiry_date ? ` (Expiry: ${top.expiry_date})` : ''
              }`;
              if (fileRec.mime_type.startsWith('image/')) {
                await this.deps.whatsappClient.sendImage(user.whatsapp_user_id, mediaId, { caption });
              } else {
                await this.deps.whatsappClient.sendDocument(user.whatsapp_user_id, mediaId, filename, { caption });
              }
              sentNativeFile = true;
            }
          } catch (err) {
            logger.warn({ err, docId: top.id }, 'Failed to send native WhatsApp file; falling back to signed link');
          }
        }

        const lines = docs.slice(0, 3).map((d, idx) => {
          const st = getExpiryStatus(d.expiry_date, prefs.timezone);
          const link =
            d.size_bytes > 0
              ? `\nDownload (15m link): ${this.deps.docVaultService!.buildFileUrl(user.id, d.id)}`
              : '';
          const sentNote = idx === 0 && sentNativeFile ? '\n_(Sent above as the original file)_' : '';
          return `${docTypeEmoji(d.doc_type)} *${d.title}*\n${d.doc_type}${d.issuer ? ` • ${d.issuer}` : ''}${d.document_number_masked ? ` • No: ${d.document_number_masked}` : ''}${d.expiry_date ? `\nExpiry: *${d.expiry_date}* (${st.label})` : ''}${sentNote}${link}`;
        });
        return lines.join('\n\n');
      }

      case 'DELETE_DOCUMENT': {
        if (!this.deps.docVaultService) {
          return 'DocVault is not enabled yet.';
        }
        const q = action.search_query ?? action.title ?? '';
        const matches = q ? await this.deps.docVaultService.searchDocuments(user.id, q) : [];
        if (matches.length === 0) {
          return 'Which document should I delete? Try sending "open vault" to delete it directly.';
        }
        const deleted = await this.deps.docVaultService.deleteDocument(matches[0].id, user.id);
        return deleted
          ? `Deleted "${deleted.title}" and cancelled its linked expiry reminders.`
          : "I couldn't find that document.";
      }

      case 'LOG_EXPENSE': {
        if (!this.deps.expenseService) {
          return 'Expense tracking is not enabled yet.';
        }
        const exp = action.expense;
        if (!exp?.amount || exp.amount <= 0) {
          return action.clarification_question ?? 'How much did you spend (or receive)?';
        }
        const parsedDate = exp.spent_at ? DateTime.fromISO(exp.spent_at) : null;
        const spentAt = parsedDate?.isValid ? parsedDate.toJSDate() : new Date();
        const description =
          exp.description?.trim() ||
          action.title?.trim() ||
          exp.merchant?.trim() ||
          exp.category ||
          'Expense';

        const result = await this.deps.expenseService.logEntry({
          userId: user.id,
          timezone: prefs.timezone,
          amount: exp.amount,
          currency: exp.currency ?? 'INR',
          entryType: exp.entry_type ?? 'expense',
          category: exp.category ?? 'other',
          description,
          merchant: exp.merchant ?? null,
          paymentMethod: exp.payment_method ?? null,
          spentAt,
          sourceMessageId: messageRecordId,
        });
        return this.deps.expenseService.formatLoggedReply(result);
      }

      case 'LIST_EXPENSES': {
        if (!this.deps.expenseService) {
          return 'Expense tracking is not enabled yet.';
        }
        return this.deps.expenseService.formatListReply({
          userId: user.id,
          timezone: prefs.timezone,
          scope: action.expense?.scope ?? 'month',
          category: action.expense?.category ?? null,
        });
      }

      case 'EXPENSE_SUMMARY': {
        if (!this.deps.expenseService) {
          return 'Expense tracking is not enabled yet.';
        }
        return this.deps.expenseService.formatSummaryReply({
          userId: user.id,
          timezone: prefs.timezone,
          scope: action.expense?.scope ?? 'month',
          category: action.expense?.category ?? null,
        });
      }

      case 'SET_BUDGET': {
        if (!this.deps.expenseService) {
          return 'Expense tracking is not enabled yet.';
        }
        const limit = action.expense?.amount;
        if (!limit || limit <= 0) {
          return 'What monthly budget amount would you like to set?';
        }
        const category = action.expense?.budget_category ?? 'total';
        const budget = await this.deps.expenseService.setBudget({
          userId: user.id,
          category,
          monthlyLimit: limit,
          currency: action.expense?.currency ?? 'INR',
        });
        const label = budget.category === 'total' ? 'monthly budget' : `${budget.category} budget`;
        return `✅ Set your ${label} to *${formatMoney(budget.monthly_limit, budget.currency)}*. I'll warn you at 80% and 100%.`;
      }

      case 'DELETE_EXPENSE': {
        if (!this.deps.expenseService) {
          return 'Expense tracking is not enabled yet.';
        }
        const deleted = await this.deps.expenseService.deleteExpense({
          userId: user.id,
          searchQuery: action.search_query ?? action.title ?? null,
        });
        if (!deleted) {
          return "I couldn't find a matching expense to delete.";
        }
        return `Deleted expense: *${formatMoney(deleted.amount, deleted.currency)}* — ${deleted.description}.`;
      }

      case 'UNSUPPORTED_TRIGGER': {
        if (action.suggested_reply) {
          return action.suggested_reply;
        }
        if (language === 'hi') {
          return 'मैं लोकेशन या ऐप/मैसेज ट्रिगर ऑटोमैटिकली डिटेक्ट नहीं कर सकता। क्या आप इसके बदले किसी फिक्स्ड टाइम पर रिमाइंडर सेट करना चाहेंगे?';
        }
        if (language === 'hinglish') {
          return 'Main location ya message triggers automatically detect nahi kar sakta. Kya main iske badle kisi fixed time par remind kar doon?';
        }
        return "I can't automatically detect location, app, or incoming-message triggers yet. Would you like me to set a reminder for a fixed time instead?";
      }

      case 'GENERAL_QUESTION':
      default:
        return action.suggested_reply ?? "I'm here! Send me a reminder, voice note, or something to save.";
    }
  }

  private async tryAcknowledgeActiveNag(
    user: UserRecord,
    rawText: string
  ): Promise<string | null> {
    if (typeof this.deps.reminderRepo.findActiveNaggingByUser !== 'function') {
      return null;
    }
    const active = await this.deps.reminderRepo.findActiveNaggingByUser(user.id);
    if (active.length === 0) {
      return null;
    }

    const lower = rawText.trim().toLowerCase();
    const defaultAckPhrases = [
      'good morning',
      'gm',
      'uth gaya',
      'uth gayi',
      'utha hu',
      'awake',
      'done',
      'stop',
      'ok',
      'okay',
      'band karo',
      'bas',
    ];

    const matched: ReminderRecord[] = [];
    for (const r of active) {
      const kw = r.ack_keyword?.trim().toLowerCase();
      const kwMatch = Boolean(kw && lower.includes(kw));
      const genericMatch =
        lower.length <= 32 &&
        defaultAckPhrases.some((p) => lower === p || lower.startsWith(`${p} `) || lower.endsWith(` ${p}`));
      if (kwMatch || genericMatch) {
        matched.push(r);
      }
    }

    if (matched.length === 0) {
      return null;
    }

    for (const r of matched) {
      await this.deps.reminderService.completeReminder(r.id, user.id);
    }

    if (matched.length === 1) {
      const title = matched[0].title;
      return lower.includes('morning') || lower === 'gm'
        ? `Good morning! Stopped repeating reminders for "${title}".`
        : `Got it! Stopped repeating reminders for "${title}".`;
    }
    return `Got it! Stopped ${matched.length} repeating reminders.`;
  }

  private async resolveTargetReminderId(
    userId: string,
    action: ExtractedAction
  ): Promise<string | null> {
    if (isValidUuid(action.target_reminder_id)) {
      return action.target_reminder_id;
    }
    if (action.search_query || action.title) {
      const matches = await this.deps.reminderRepo.search(
        userId,
        action.search_query ?? action.title ?? '',
        1
      );
      return matches[0]?.id ?? null;
    }
    return null;
  }
}
