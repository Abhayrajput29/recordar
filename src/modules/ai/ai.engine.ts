import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import { loadConfig } from '../../config/env';
import { logger } from '../../config/logger';
import { ConfigurationError, ExternalServiceError } from '../../shared/errors';
import { hasSuspiciousPromptInjection, sanitizeUserText } from '../../utils/sanitization';
import { aiAnalysisResultSchema, AIAnalysisResult } from './ai.schema';
import { buildSystemPrompt, buildUserContextBlock, PromptContext } from './ai.prompts';

export interface AIIntentEngine {
  analyzeMessage(text: string, context: PromptContext): Promise<AIAnalysisResult>;
}

const JSON_CONTRACT_INSTRUCTIONS = `
OUTPUT FORMAT (STRICT JSON OBJECT ONLY — no markdown, no code fences, no extra prose):
{
  "language": "en" | "hi" | "hinglish",
  "overall_confidence": number (0 to 1),
  "assistant_reply": string | null,
  "actions": [
    {
      "intent": "CREATE_REMINDER" | "CREATE_RECURRING_REMINDER" | "CREATE_NOTE" | "SEARCH_NOTES" | "LIST_NOTES" | "UPDATE_NOTE" | "DELETE_NOTE" | "CLEAR_NOTES" | "EXPORT_DATA" | "SEARCH_REMINDERS" | "LIST_REMINDERS" | "UPDATE_REMINDER" | "DELETE_REMINDER" | "CLEAR_REMINDERS" | "SNOOZE_REMINDER" | "COMPLETE_REMINDER" | "UPDATE_PREFERENCE" | "CONFIRM_PENDING" | "DECLINE_PENDING" | "SAVE_DOCUMENT" | "LIST_DOCUMENTS" | "SEARCH_DOCUMENTS" | "DELETE_DOCUMENT" | "OPEN_VAULT" | "LOG_EXPENSE" | "LIST_EXPENSES" | "EXPENSE_SUMMARY" | "SET_BUDGET" | "DELETE_EXPENSE" | "UNSUPPORTED_TRIGGER" | "GENERAL_QUESTION" | "CLARIFICATION_REQUIRED",
      "title": string | null,
      "description": string | null,
      "due_at": string (ISO-8601 with timezone offset) | null,
      "timezone": string | null,
      "recurrence": {
        "freq": "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY",
        "interval": number,
        "byWeekday": ("MO"|"TU"|"WE"|"TH"|"FR"|"SA"|"SU")[] | null,
        "byMonthDay": number[] | null,
        "until": string | null,
        "count": number | null,
        "hour": number | null,
        "minute": number | null
      } | null,
      "priority": "low" | "normal" | "high" | null,
      "advance_minutes": number | null,
      "snooze_minutes": number | null,
      "repeat_until_reply": boolean | null,
      "repeat_interval_minutes": number (1 to 120, e.g. 1 for "har 1 min") | null,
      "ack_keyword": string (phrase that stops the repeating alarm, e.g. "good morning") | null,
      "list_scope": "all" | "today" | "tomorrow" | "upcoming" | "overdue" | null,
      "search_query": string | null,
      "target_reminder_id": string | null,
      "target_note_id": string | null,
      "note_category": string | null,
      "note_tags": string[] | null,
      "preference_update": {
        "preferred_language": "en" | "hi" | "hinglish" | null,
        "timezone": string | null,
        "daily_summary_enabled": boolean | null,
        "daily_summary_time": string | null,
        "weekly_summary_enabled": boolean | null,
        "weekly_summary_day": number | null,
        "weekly_summary_time": string | null,
        "proactive_suggestions_enabled": boolean | null,
        "default_reminder_advance_minutes": number | null,
        "morning_hour": number | null,
        "afternoon_hour": number | null,
        "evening_hour": number | null,
        "night_hour": number | null
      } | null,
      "expense": {
        "amount": number | null,
        "currency": string (3-letter ISO code, default "INR") | null,
        "entry_type": "expense" | "income" | null,
        "category": "food" | "groceries" | "transport" | "shopping" | "bills" | "health" | "education" | "entertainment" | "travel" | "rent" | "salary" | "freelance" | "other" | null,
        "budget_category": "total" | "food" | "groceries" | "transport" | "shopping" | "bills" | "health" | "education" | "entertainment" | "travel" | "rent" | "other" | null,
        "description": string | null,
        "merchant": string | null,
        "payment_method": "upi" | "cash" | "card" | "netbanking" | "wallet" | "other" | null,
        "spent_at": string (ISO-8601 with timezone offset) | null,
        "scope": "today" | "yesterday" | "week" | "month" | "last_month" | "all" | null
      } | null,
      "confidence": number (0 to 1),
      "needs_clarification": boolean,
      "clarification_question": string | null,
      "suggested_reply": string | null
    }
  ]
}`;

export class OpenAIIntentEngine implements AIIntentEngine {
  private readonly client: OpenAI | null;
  private readonly model: string;
  private readonly isCustomBaseUrl: boolean;

  constructor(options?: {
    apiKey?: string;
    baseURL?: string;
    model?: string;
    timeoutMs?: number;
  }) {
    const config = loadConfig();
    const apiKey = options?.apiKey ?? config.OPENAI_API_KEY;
    const baseURL = options?.baseURL ?? (config.OPENAI_BASE_URL || undefined);
    this.model = options?.model ?? config.OPENAI_MODEL;
    this.isCustomBaseUrl = Boolean(baseURL);

    this.client = apiKey
      ? new OpenAI({
          apiKey,
          ...(baseURL ? { baseURL } : {}),
          timeout: options?.timeoutMs ?? config.OPENAI_TIMEOUT_MS,
          maxRetries: 2,
        })
      : null;
  }

  async analyzeMessage(rawText: string, context: PromptContext): Promise<AIAnalysisResult> {
    if (!this.client) {
      throw new ConfigurationError(
        'OPENAI_API_KEY is not configured. Set OPENAI_API_KEY to enable AI intent understanding.'
      );
    }

    const sanitized = sanitizeUserText(rawText, 4000);
    if (hasSuspiciousPromptInjection(sanitized)) {
      logger.warn(
        { sourceKind: context.sourceKind, isForwarded: context.isForwarded },
        'Potential prompt-injection pattern detected in inbound message; treating strictly as untrusted data'
      );
    }

    const systemPrompt = buildSystemPrompt(context);
    const userPrompt = buildUserContextBlock(context, sanitized);

    try {
      // Custom OpenAI-compatible endpoints (Gemini, Groq, OpenRouter) often reject
      // strict OpenAI json_schema with 400; use json_object + strict Zod validation.
      if (!this.isCustomBaseUrl) {
        const completion = await this.client.beta.chat.completions.parse({
          model: this.model,
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          response_format: zodResponseFormat(aiAnalysisResultSchema, 'recordar_intent_analysis'),
        });

        const message = completion.choices[0]?.message;
        if (message?.refusal) {
          logger.warn({ refusal: message.refusal }, 'AI refused intent extraction');
          return this.buildRefusalFallback(context);
        }
        if (!message?.parsed) {
          throw new ExternalServiceError('OpenAI', 'Structured output response was empty');
        }
        return aiAnalysisResultSchema.parse(message.parsed);
      }

      const completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `${systemPrompt}\n${JSON_CONTRACT_INSTRUCTIONS}` },
          { role: 'user', content: userPrompt },
        ],
      });

      const rawContent = completion.choices[0]?.message?.content ?? '';
      const cleaned = rawContent
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '');

      if (!cleaned) {
        throw new ExternalServiceError('OpenAI', 'JSON output response was empty');
      }

      const parsedJson = JSON.parse(cleaned);
      return aiAnalysisResultSchema.parse(parsedJson);
    } catch (err) {
      if (err instanceof ConfigurationError || err instanceof ExternalServiceError) {
        throw err;
      }
      logger.error({ err, model: this.model }, 'OpenAI intent analysis failed');
      throw new ExternalServiceError('OpenAI', 'Failed to analyze message intent');
    }
  }

  private buildRefusalFallback(context: PromptContext): AIAnalysisResult {
    return {
      language: (context.preferredLanguage as 'en' | 'hi' | 'hinglish') || 'en',
      overall_confidence: 0,
      assistant_reply: "I couldn't process that message safely. Could you rephrase it?",
      actions: [
        {
          intent: 'CLARIFICATION_REQUIRED',
          title: null,
          description: null,
          due_at: null,
          timezone: context.timezone,
          recurrence: null,
          priority: null,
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
          confidence: 0,
          needs_clarification: true,
          clarification_question: "I couldn't understand that safely. Could you rephrase it?",
          suggested_reply: null,
        },
      ],
    };
  }
}
