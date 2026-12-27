import { loadConfig } from '../../config/env';
import { logger } from '../../config/logger';
import { ConfigurationError, ExternalServiceError } from '../../shared/errors';
import {
  InteractiveButton,
  InteractiveListSection,
  WhatsAppSendResult,
} from './whatsapp.types';

export interface DownloadedMedia {
  buffer: Buffer;
  mimeType: string;
  sizeBytes: number;
}

export class WhatsAppClient {
  private readonly apiVersion: string;
  private readonly phoneNumberId: string | undefined;
  private readonly accessToken: string | undefined;
  private readonly maxMediaSizeBytes: number;
  private readonly timeoutMs: number;

  constructor(options?: {
    apiVersion?: string;
    phoneNumberId?: string;
    accessToken?: string;
    maxMediaSizeBytes?: number;
    timeoutMs?: number;
  }) {
    const config = loadConfig();
    this.apiVersion = options?.apiVersion ?? config.WHATSAPP_API_VERSION;
    this.phoneNumberId = options?.phoneNumberId ?? config.WHATSAPP_PHONE_NUMBER_ID;
    this.accessToken = options?.accessToken ?? config.WHATSAPP_ACCESS_TOKEN;
    this.maxMediaSizeBytes = options?.maxMediaSizeBytes ?? config.MAX_MEDIA_SIZE_BYTES;
    this.timeoutMs = options?.timeoutMs ?? config.WHATSAPP_TIMEOUT_MS;
  }

  private get graphBaseUrl(): string {
    return `https://graph.facebook.com/${this.apiVersion}`;
  }

  private assertConfigured(): { phoneNumberId: string; accessToken: string } {
    if (!this.phoneNumberId || !this.accessToken) {
      throw new ConfigurationError(
        'Meta WhatsApp Business Cloud API is not configured. Set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN.'
      );
    }
    return {
      phoneNumberId: this.phoneNumberId,
      accessToken: this.accessToken,
    };
  }

  private async postMessage(payload: Record<string, unknown>): Promise<WhatsAppSendResult> {
    const { phoneNumberId, accessToken } = this.assertConfigured();
    const url = `${this.graphBaseUrl}/${phoneNumberId}/messages`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...payload,
        }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      throw new ExternalServiceError('WhatsApp', msg, { url }, true);
    }

    const data = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string; code?: number; type?: string };
    };

    if (!response.ok) {
      const errorMsg = data.error?.message ?? `HTTP ${response.status}`;
      // Only 429 (rate limit) and 5xx errors are safely retryable.
      // 400/401/403/404 are permanent configuration or payload errors.
      const retryable = response.status === 429 || response.status >= 500;
      logger.error(
        { status: response.status, errorCode: data.error?.code, retryable, errorMsg },
        'WhatsApp Cloud API message send failed'
      );
      throw new ExternalServiceError(
        'WhatsApp',
        errorMsg,
        { status: response.status, code: data.error?.code },
        retryable
      );
    }

    const messageId = data.messages?.[0]?.id;
    if (!messageId) {
      throw new ExternalServiceError(
        'WhatsApp',
        'Response did not include a message ID',
        data
      );
    }

    return { messageId, raw: data };
  }

  async sendText(
    to: string,
    body: string,
    options?: { replyToMessageId?: string; previewUrl?: boolean }
  ): Promise<WhatsAppSendResult> {
    const trimmed = body.slice(0, 4096);
    const payload: Record<string, unknown> = {
      to,
      type: 'text',
      text: {
        body: trimmed,
        preview_url: options?.previewUrl ?? false,
      },
    };
    if (options?.replyToMessageId) {
      payload.context = { message_id: options.replyToMessageId };
    }
    return this.postMessage(payload);
  }

  async sendInteractiveButtons(
    to: string,
    bodyText: string,
    buttons: InteractiveButton[],
    options?: { footer?: string; replyToMessageId?: string }
  ): Promise<WhatsAppSendResult> {
    if (buttons.length === 0 || buttons.length > 3) {
      throw new Error('WhatsApp interactive reply buttons require 1 to 3 buttons.');
    }

    const payload: Record<string, unknown> = {
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: bodyText.slice(0, 1024) },
        ...(options?.footer ? { footer: { text: options.footer.slice(0, 60) } } : {}),
        action: {
          buttons: buttons.map((b) => ({
            type: 'reply',
            reply: {
              id: b.id.slice(0, 256),
              title: b.title.slice(0, 20),
            },
          })),
        },
      },
    };
    if (options?.replyToMessageId) {
      payload.context = { message_id: options.replyToMessageId };
    }
    return this.postMessage(payload);
  }

  async sendInteractiveList(
    to: string,
    bodyText: string,
    buttonLabel: string,
    sections: InteractiveListSection[]
  ): Promise<WhatsAppSendResult> {
    const payload: Record<string, unknown> = {
      to,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: bodyText.slice(0, 1024) },
        action: {
          button: buttonLabel.slice(0, 20),
          sections: sections.slice(0, 10).map((section) => ({
            title: section.title.slice(0, 24),
            rows: section.rows.slice(0, 10).map((row) => ({
              id: row.id.slice(0, 200),
              title: row.title.slice(0, 24),
              ...(row.description ? { description: row.description.slice(0, 72) } : {}),
            })),
          })),
        },
      },
    };
    return this.postMessage(payload);
  }

  /**
   * Send an approved Meta utility template message (required outside the 24-hour customer service window).
   */
  async sendTemplate(
    to: string,
    templateName: string,
    languageCode: string,
    bodyParameters: string[]
  ): Promise<WhatsAppSendResult> {
    const payload: Record<string, unknown> = {
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
        components:
          bodyParameters.length > 0
            ? [
                {
                  type: 'body',
                  parameters: bodyParameters.map((text) => ({
                    type: 'text',
                    text: text.slice(0, 1024),
                  })),
                },
              ]
            : [],
      },
    };
    return this.postMessage(payload);
  }

  async uploadMedia(
    buffer: Buffer,
    mimeType: string,
    filename: string
  ): Promise<string> {
    const { phoneNumberId, accessToken } = this.assertConfigured();
    const url = `${this.graphBaseUrl}/${phoneNumberId}/media`;

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
    form.append('file', blob, filename);

    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(this.timeoutMs),
      body: form,
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string; code?: number };
    };

    if (!response.ok || !data.id) {
      throw new ExternalServiceError(
        'WhatsAppMedia',
        data.error?.message ?? `Failed to upload media (HTTP ${response.status})`,
        { status: response.status, code: data.error?.code },
        response.status === 429 || response.status >= 500
      );
    }

    return data.id;
  }

  async sendDocument(
    to: string,
    mediaId: string,
    filename: string,
    options?: { caption?: string; replyToMessageId?: string }
  ): Promise<WhatsAppSendResult> {
    const payload: Record<string, unknown> = {
      to,
      type: 'document',
      document: {
        id: mediaId,
        filename: filename.slice(0, 240),
        ...(options?.caption ? { caption: options.caption.slice(0, 1024) } : {}),
      },
    };
    if (options?.replyToMessageId) {
      payload.context = { message_id: options.replyToMessageId };
    }
    return this.postMessage(payload);
  }

  async sendImage(
    to: string,
    mediaId: string,
    options?: { caption?: string; replyToMessageId?: string }
  ): Promise<WhatsAppSendResult> {
    const payload: Record<string, unknown> = {
      to,
      type: 'image',
      image: {
        id: mediaId,
        ...(options?.caption ? { caption: options.caption.slice(0, 1024) } : {}),
      },
    };
    if (options?.replyToMessageId) {
      payload.context = { message_id: options.replyToMessageId };
    }
    return this.postMessage(payload);
  }

  async markAsRead(whatsappMessageId: string): Promise<void> {
    try {
      const { phoneNumberId, accessToken } = this.assertConfigured();
      await fetch(`${this.graphBaseUrl}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: whatsappMessageId,
        }),
      });
    } catch (err) {
      logger.warn({ err, whatsappMessageId }, 'Failed to mark WhatsApp message as read');
    }
  }

  async downloadMedia(mediaId: string): Promise<DownloadedMedia> {
    const { accessToken } = this.assertConfigured();

    // Step 1: Fetch media metadata & temporary download URL from Graph API
    const metaRes = await fetch(`${this.graphBaseUrl}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!metaRes.ok) {
      throw new ExternalServiceError(
        'WhatsAppMedia',
        `Failed to fetch media metadata (HTTP ${metaRes.status})`
      );
    }

    const meta = (await metaRes.json()) as {
      url?: string;
      mime_type?: string;
      file_size?: number;
    };

    if (!meta.url) {
      throw new ExternalServiceError('WhatsAppMedia', 'Media metadata missing download URL');
    }

    if (meta.file_size && meta.file_size > this.maxMediaSizeBytes) {
      throw new ExternalServiceError(
        'WhatsAppMedia',
        `Media file exceeds maximum allowed size (${meta.file_size} > ${this.maxMediaSizeBytes})`
      );
    }

    // Step 2: Download binary media bytes with Bearer auth
    const fileRes = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!fileRes.ok) {
      throw new ExternalServiceError(
        'WhatsAppMedia',
        `Failed to download media binary (HTTP ${fileRes.status})`
      );
    }

    const arrayBuffer = await fileRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.byteLength > this.maxMediaSizeBytes) {
      throw new ExternalServiceError(
        'WhatsAppMedia',
        `Downloaded media exceeds maximum allowed size (${buffer.byteLength} bytes)`
      );
    }

    return {
      buffer,
      mimeType: meta.mime_type ?? fileRes.headers.get('content-type') ?? 'application/octet-stream',
      sizeBytes: buffer.byteLength,
    };
  }
}
