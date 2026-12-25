export interface WhatsAppSendResult {
  messageId: string;
  raw: unknown;
}

export interface InteractiveButton {
  id: string;
  title: string; // Max 20 chars per Meta spec
}

export interface InteractiveListRow {
  id: string;
  title: string; // Max 24 chars
  description?: string; // Max 72 chars
}

export interface InteractiveListSection {
  title: string;
  rows: InteractiveListRow[];
}

export interface NormalizedIncomingMessage {
  whatsappMessageId: string;
  from: string; // E.164 digits only
  profileName: string | null;
  timestamp: Date;
  type:
    | 'text'
    | 'audio'
    | 'image'
    | 'document'
    | 'interactive'
    | 'button'
    | 'unsupported';
  text: string | null;
  caption: string | null;
  mediaId: string | null;
  mediaMimeType: string | null;
  mediaFilename: string | null;
  isForwarded: boolean;
  isFrequentlyForwarded: boolean;
  replyToWhatsappMessageId: string | null;
  interactiveReplyId: string | null;
  interactiveReplyTitle: string | null;
}

export interface NormalizedStatusEvent {
  whatsappMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  recipientId: string;
  timestamp: Date;
  errorCode?: number;
  errorMessage?: string;
}

export interface ParsedWebhookPayload {
  messages: NormalizedIncomingMessage[];
  statuses: NormalizedStatusEvent[];
}
