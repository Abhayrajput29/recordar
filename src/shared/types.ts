export type SupportedLanguage = 'en' | 'hi' | 'hinglish';

export type ReminderStatus = 'pending' | 'completed' | 'cancelled' | 'overdue' | 'sent';
export type ReminderPriority = 'low' | 'normal' | 'high';

export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export interface RecurrenceRule {
  freq: RecurrenceFrequency;
  interval: number;
  byWeekday?: Array<'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'>;
  byMonthDay?: number[];
  until?: string | null;
  count?: number | null;
  hour?: number;
  minute?: number;
}

export interface UserRecord {
  id: string;
  whatsapp_user_id: string;
  display_name: string | null;
  timezone: string;
  preferred_language: SupportedLanguage;
  last_inbound_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface UserPreferencesRecord {
  id: string;
  user_id: string;
  daily_summary_enabled: boolean;
  daily_summary_time: string; // HH:mm
  weekly_summary_enabled: boolean;
  weekly_summary_day: number; // 0 = Sun ... 6 = Sat
  weekly_summary_time: string; // HH:mm
  proactive_suggestions_enabled: boolean;
  default_reminder_advance_minutes: number;
  preferred_language: SupportedLanguage;
  timezone: string;
  morning_hour: number | null;
  afternoon_hour: number | null;
  evening_hour: number | null;
  night_hour: number | null;
  created_at: Date;
  updated_at: Date;
}

export interface ReminderRecord {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  due_at: Date;
  timezone: string;
  recurrence_rule: RecurrenceRule | null;
  status: ReminderStatus;
  priority: ReminderPriority;
  advance_minutes: number;
  source_message_id: string | null;
  bullmq_job_id: string | null;
  advance_job_id: string | null;
  last_triggered_at: Date | null;
  snoozed_until: Date | null;
  repeat_until_reply?: boolean;
  repeat_interval_minutes?: number | null;
  ack_keyword?: string | null;
  nag_attempts?: number;
  max_nag_attempts?: number;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
}

export interface NoteRecord {
  id: string;
  user_id: string;
  title: string;
  content: string;
  category: string;
  tags: string[];
  source_message_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export type MessageDirection = 'inbound' | 'outbound';
export type MessageProcessingStatus =
  | 'received'
  | 'queued'
  | 'processing'
  | 'processed'
  | 'failed'
  | 'ignored';

export interface MessageRecord {
  id: string;
  user_id: string;
  whatsapp_message_id: string;
  direction: MessageDirection;
  message_type: string;
  original_content: string | null;
  transcription: string | null;
  extracted_text: string | null;
  is_forwarded: boolean;
  reply_to_whatsapp_id: string | null;
  media_id: string | null;
  media_mime_type: string | null;
  processing_status: MessageProcessingStatus;
  processing_error: string | null;
  created_at: Date;
}

export type NotificationKind = 'due' | 'advance' | 'daily_summary' | 'weekly_summary' | 'proactive';
export type DeliveryMode = 'freeform' | 'template';
export type DeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';

export interface NotificationLogRecord {
  id: string;
  reminder_id: string | null;
  user_id: string;
  notification_kind: NotificationKind;
  idempotency_key: string;
  delivery_mode: DeliveryMode;
  template_name: string | null;
  delivery_status: DeliveryStatus;
  whatsapp_message_id: string | null;
  attempt_count: number;
  last_error: string | null;
  sent_at: Date | null;
  created_at: Date;
}

export type PendingActionType =
  | 'clarification'
  | 'forwarded_confirm'
  | 'duplicate_reminder_confirm'
  | 'delete_confirm';

export interface PendingActionRecord {
  id: string;
  user_id: string;
  source_message_id: string | null;
  action_type: PendingActionType;
  payload: Record<string, unknown>;
  status: 'open' | 'resolved' | 'expired';
  expires_at: Date;
  created_at: Date;
}

export interface WhatsAppTemplateRecord {
  id: string;
  name: string;
  language: string;
  category: string;
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED';
  body_preview: string | null;
  updated_at: Date;
}
