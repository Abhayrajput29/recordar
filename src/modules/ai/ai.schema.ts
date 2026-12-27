import { z } from 'zod';

export const supportedLanguageSchema = z.enum(['en', 'hi', 'hinglish']);

export const weekdaySchema = z.enum(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);

export const recurrenceRuleSchema = z.object({
  freq: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']),
  interval: z.number().int().min(1).max(365),
  byWeekday: z.array(weekdaySchema).nullable(),
  byMonthDay: z.array(z.number().int().min(1).max(31)).nullable(),
  until: z.string().nullable(),
  count: z.number().int().min(1).max(1000).nullable(),
  hour: z.number().int().min(0).max(23).nullable(),
  minute: z.number().int().min(0).max(59).nullable(),
});

export const intentTypeSchema = z.enum([
  'CREATE_REMINDER',
  'CREATE_RECURRING_REMINDER',
  'CREATE_NOTE',
  'SEARCH_NOTES',
  'LIST_NOTES',
  'UPDATE_NOTE',
  'DELETE_NOTE',
  'CLEAR_NOTES',
  'EXPORT_DATA',
  'SEARCH_REMINDERS',
  'LIST_REMINDERS',
  'UPDATE_REMINDER',
  'DELETE_REMINDER',
  'CLEAR_REMINDERS',
  'SNOOZE_REMINDER',
  'COMPLETE_REMINDER',
  'UPDATE_PREFERENCE',
  'CONFIRM_PENDING',
  'DECLINE_PENDING',
  'SAVE_DOCUMENT',
  'LIST_DOCUMENTS',
  'SEARCH_DOCUMENTS',
  'DELETE_DOCUMENT',
  'OPEN_VAULT',
  'LOG_EXPENSE',
  'LIST_EXPENSES',
  'EXPENSE_SUMMARY',
  'SET_BUDGET',
  'DELETE_EXPENSE',
  'UNSUPPORTED_TRIGGER',
  'GENERAL_QUESTION',
  'CLARIFICATION_REQUIRED',
]);

export const reminderListScopeSchema = z.enum(['all', 'today', 'tomorrow', 'upcoming', 'overdue']);

export const preferenceUpdateSchema = z.object({
  preferred_language: supportedLanguageSchema.nullable(),
  timezone: z.string().nullable(),
  daily_summary_enabled: z.boolean().nullable(),
  daily_summary_time: z.string().nullable(), // HH:mm
  weekly_summary_enabled: z.boolean().nullable(),
  weekly_summary_day: z.number().int().min(0).max(6).nullable(),
  weekly_summary_time: z.string().nullable(), // HH:mm
  proactive_suggestions_enabled: z.boolean().nullable(),
  default_reminder_advance_minutes: z.number().int().min(0).max(1440).nullable(),
  morning_hour: z.number().int().min(0).max(23).nullable(),
  afternoon_hour: z.number().int().min(0).max(23).nullable(),
  evening_hour: z.number().int().min(0).max(23).nullable(),
  night_hour: z.number().int().min(0).max(23).nullable(),
});

export const expenseCategorySchema = z.enum([
  'food',
  'groceries',
  'transport',
  'shopping',
  'bills',
  'health',
  'education',
  'entertainment',
  'travel',
  'rent',
  'salary',
  'freelance',
  'other',
]);

export const expenseScopeSchema = z.enum([
  'today',
  'yesterday',
  'week',
  'month',
  'last_month',
  'all',
]);

export const paymentMethodSchema = z.enum([
  'upi',
  'cash',
  'card',
  'netbanking',
  'wallet',
  'other',
]);

export const expensePayloadSchema = z.object({
  amount: z.number().positive().max(100000000).nullable(),
  currency: z.string().nullable(), // 3-letter ISO code, e.g. INR
  entry_type: z.enum(['expense', 'income']).nullable(),
  category: expenseCategorySchema.nullable(),
  budget_category: z
    .enum([
      'total',
      'food',
      'groceries',
      'transport',
      'shopping',
      'bills',
      'health',
      'education',
      'entertainment',
      'travel',
      'rent',
      'other',
    ])
    .nullable(),
  description: z.string().nullable(),
  merchant: z.string().nullable(),
  payment_method: paymentMethodSchema.nullable(),
  spent_at: z.string().nullable(), // ISO-8601 timestamp with timezone offset
  scope: expenseScopeSchema.nullable(),
});

export const extractedActionSchema = z.object({
  intent: intentTypeSchema,
  title: z.string().nullable(),
  description: z.string().nullable(),
  due_at: z.string().nullable(), // ISO-8601 timestamp with offset or UTC
  timezone: z.string().nullable(),
  recurrence: recurrenceRuleSchema.nullable(),
  priority: z.enum(['low', 'normal', 'high']).nullable(),
  advance_minutes: z.number().int().min(0).max(1440).nullable(),
  snooze_minutes: z.number().int().min(1).max(10080).nullable(),
  repeat_until_reply: z.boolean().nullable(),
  repeat_interval_minutes: z.number().int().min(1).max(120).nullable(),
  ack_keyword: z.string().nullable(),
  list_scope: reminderListScopeSchema.nullable(),
  search_query: z.string().nullable(),
  target_reminder_id: z.string().nullable(),
  target_note_id: z.string().nullable(),
  note_category: z.string().nullable(),
  note_tags: z.array(z.string()).nullable(),
  preference_update: preferenceUpdateSchema.nullable(),
  expense: expensePayloadSchema.nullable(),
  confidence: z.number().min(0).max(1),
  needs_clarification: z.boolean(),
  clarification_question: z.string().nullable(),
  suggested_reply: z.string().nullable(),
});

export const aiAnalysisResultSchema = z.object({
  language: supportedLanguageSchema,
  actions: z.array(extractedActionSchema).min(1).max(10),
  overall_confidence: z.number().min(0).max(1),
  assistant_reply: z.string().nullable(),
});

export type AIAnalysisResult = z.infer<typeof aiAnalysisResultSchema>;
export type ExtractedAction = z.infer<typeof extractedActionSchema>;
export type IntentType = z.infer<typeof intentTypeSchema>;
