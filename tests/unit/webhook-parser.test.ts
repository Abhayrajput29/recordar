import { describe, expect, it } from 'vitest';
import { parseMetaWebhookPayload } from '../../src/modules/webhook/webhook.parser';

describe('parseMetaWebhookPayload', () => {
  it('parses text, voice note, forwarded messages, and status updates', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'entry_1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                contacts: [{ wa_id: '919876543210', profile: { name: 'Abhay' } }],
                messages: [
                  {
                    id: 'wamid.text1',
                    from: '919876543210',
                    timestamp: '1766580000',
                    type: 'text',
                    text: { body: 'Kal subah 8 baje assignment submit karna' },
                    context: { forwarded: true },
                  },
                  {
                    id: 'wamid.audio1',
                    from: '919876543210',
                    timestamp: '1766580010',
                    type: 'audio',
                    audio: { id: 'media_123', mime_type: 'audio/ogg; codecs=opus', voice: true },
                  },
                ],
                statuses: [
                  {
                    id: 'wamid.out1',
                    status: 'delivered',
                    timestamp: '1766580020',
                    recipient_id: '919876543210',
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const result = parseMetaWebhookPayload(payload);
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]).toMatchObject({
      whatsappMessageId: 'wamid.text1',
      from: '919876543210',
      profileName: 'Abhay',
      type: 'text',
      isForwarded: true,
    });
    expect(result.messages[1]).toMatchObject({
      whatsappMessageId: 'wamid.audio1',
      type: 'audio',
      mediaId: 'media_123',
      mediaMimeType: 'audio/ogg; codecs=opus',
    });
    expect(result.statuses[0]).toMatchObject({
      whatsappMessageId: 'wamid.out1',
      status: 'delivered',
    });
  });

  it('rejects invalid payloads', () => {
    expect(() => parseMetaWebhookPayload({ object: 'instagram' })).toThrow();
    expect(() => parseMetaWebhookPayload(null)).toThrow();
  });
});
