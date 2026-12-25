import { DateTime } from 'luxon';
import { IntentType } from '../../src/modules/ai/ai.schema';
import { SupportedLanguage } from '../../src/shared/types';

export const DATASET_VERSION = '1.0.0';
export const SCHEMA_VERSION = '1.0.0';
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export type Difficulty = 'easy' | 'medium' | 'hard' | 'adversarial';

export type DatasetSplit = 'training' | 'evaluation';

export type RichIntent =
  | 'CREATE_REMINDER'
  | 'CREATE_MULTIPLE_REMINDERS'
  | 'CREATE_RECURRING_REMINDER'
  | 'CREATE_RELATIVE_REMINDER'
  | 'CREATE_DEADLINE_REMINDER'
  | 'CREATE_PRE_EVENT_REMINDER'
  | 'CREATE_CONDITIONAL_REMINDER'
  | 'LIST_REMINDERS'
  | 'GET_REMINDER'
  | 'UPDATE_REMINDER'
  | 'RESCHEDULE_REMINDER'
  | 'CHANGE_REMINDER_TIME'
  | 'CHANGE_REMINDER_DATE'
  | 'CHANGE_REMINDER_TASK'
  | 'DELETE_REMINDER'
  | 'CANCEL_REMINDER'
  | 'SNOOZE_REMINDER'
  | 'COMPLETE_REMINDER'
  | 'MARK_REMINDER_DONE'
  | 'PAUSE_RECURRING_REMINDER'
  | 'RESUME_RECURRING_REMINDER'
  | 'CHANGE_RECURRENCE'
  | 'DELETE_ALL_REMINDERS'
  | 'DELETE_SELECTED_REMINDERS'
  | 'SAVE_NOTE'
  | 'RETRIEVE_NOTE'
  | 'SEARCH_NOTES'
  | 'UPDATE_NOTE'
  | 'DELETE_NOTE'
  | 'DELETE_ALL_NOTES'
  | 'EXPORT_NOTES'
  | 'GENERAL_CONVERSATION'
  | 'GREETING'
  | 'THANKS'
  | 'HELP_REQUEST'
  | 'CAPABILITY_QUESTION'
  | 'INFORMATION_REQUEST'
  | 'CLARIFICATION_RESPONSE'
  | 'CONFIRMATION'
  | 'REJECTION'
  | 'CORRECTION'
  | 'CANCELLATION'
  | 'UNSUPPORTED_TRIGGER'
  | 'UNKNOWN_INTENT';

/**
 * Deterministic mapping from the expanded 44-intent taxonomy to Recordar's
 * runtime structured-output `IntentType` schema (`src/modules/ai/ai.schema.ts`).
 */
export const RICH_TO_RUNTIME_INTENT: Record<RichIntent, IntentType> = {
  CREATE_REMINDER: 'CREATE_REMINDER',
  CREATE_MULTIPLE_REMINDERS: 'CREATE_REMINDER',
  CREATE_RECURRING_REMINDER: 'CREATE_RECURRING_REMINDER',
  CREATE_RELATIVE_REMINDER: 'CREATE_REMINDER',
  CREATE_DEADLINE_REMINDER: 'CREATE_REMINDER',
  CREATE_PRE_EVENT_REMINDER: 'CREATE_REMINDER',
  CREATE_CONDITIONAL_REMINDER: 'UNSUPPORTED_TRIGGER',
  LIST_REMINDERS: 'LIST_REMINDERS',
  GET_REMINDER: 'SEARCH_REMINDERS',
  UPDATE_REMINDER: 'UPDATE_REMINDER',
  RESCHEDULE_REMINDER: 'UPDATE_REMINDER',
  CHANGE_REMINDER_TIME: 'UPDATE_REMINDER',
  CHANGE_REMINDER_DATE: 'UPDATE_REMINDER',
  CHANGE_REMINDER_TASK: 'UPDATE_REMINDER',
  DELETE_REMINDER: 'DELETE_REMINDER',
  CANCEL_REMINDER: 'DELETE_REMINDER',
  SNOOZE_REMINDER: 'SNOOZE_REMINDER',
  COMPLETE_REMINDER: 'COMPLETE_REMINDER',
  MARK_REMINDER_DONE: 'COMPLETE_REMINDER',
  PAUSE_RECURRING_REMINDER: 'UPDATE_REMINDER',
  RESUME_RECURRING_REMINDER: 'UPDATE_REMINDER',
  CHANGE_RECURRENCE: 'UPDATE_REMINDER',
  DELETE_ALL_REMINDERS: 'CLEAR_REMINDERS',
  DELETE_SELECTED_REMINDERS: 'DELETE_REMINDER',
  SAVE_NOTE: 'CREATE_NOTE',
  RETRIEVE_NOTE: 'SEARCH_NOTES',
  SEARCH_NOTES: 'SEARCH_NOTES',
  UPDATE_NOTE: 'UPDATE_NOTE',
  DELETE_NOTE: 'DELETE_NOTE',
  DELETE_ALL_NOTES: 'CLEAR_NOTES',
  EXPORT_NOTES: 'EXPORT_DATA',
  GENERAL_CONVERSATION: 'GENERAL_QUESTION',
  GREETING: 'GENERAL_QUESTION',
  THANKS: 'GENERAL_QUESTION',
  HELP_REQUEST: 'GENERAL_QUESTION',
  CAPABILITY_QUESTION: 'GENERAL_QUESTION',
  INFORMATION_REQUEST: 'GENERAL_QUESTION',
  CLARIFICATION_RESPONSE: 'CREATE_REMINDER',
  CONFIRMATION: 'CONFIRM_PENDING',
  REJECTION: 'DECLINE_PENDING',
  CORRECTION: 'UPDATE_REMINDER',
  CANCELLATION: 'DECLINE_PENDING',
  UNSUPPORTED_TRIGGER: 'UNSUPPORTED_TRIGGER',
  UNKNOWN_INTENT: 'CLARIFICATION_REQUIRED',
};

export interface ConversationTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ExpectedActionItem {
  task: string | null;
  date: string | null; // YYYY-MM-DD
  time: string | null; // HH:mm
  timezone: string;
  recurrence: {
    freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
    interval: number;
    byWeekday?: Array<'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'>;
    byMonthDay?: number[];
    until?: string | null;
    count?: number | null;
  } | null;
  repeat_until_reply?: boolean;
  repeat_interval_minutes?: number | null;
  ack_keyword?: string | null;
}

export interface DatasetExample {
  id: string;
  split: DatasetSplit;
  file_group: string;
  reference_datetime: string; // ISO-8601 with offset
  timezone: string;
  language: SupportedLanguage;
  category: string;
  difficulty: Difficulty;
  is_forwarded: boolean;
  source_kind: 'text' | 'voice' | 'forwarded';
  conversation: ConversationTurn[];
  user_message: string;
  expected_intent: RichIntent;
  expected_runtime_intent: IntentType;
  expected_actions: ExpectedActionItem[];
  clarification_required: boolean;
  expected_clarification: string | null;
  expected_entities: {
    task: string | null;
    date_expression: string | null;
    time_expression: string | null;
  };
  reasoning_tags: string[];
}

export function normalizeTextForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeRefIso(refIso: string, tz = DEFAULT_TIMEZONE): DateTime {
  const dt = DateTime.fromISO(refIso).setZone(tz);
  if (!dt.isValid) {
    throw new Error(`Invalid reference_datetime: ${refIso}`);
  }
  return dt;
}

export function formatTime24(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function formatDateIso(dt: DateTime): string {
  return dt.toFormat('yyyy-LL-dd');
}
