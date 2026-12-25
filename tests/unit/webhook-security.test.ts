import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { verifyMetaWebhookSignature } from '../../src/modules/webhook/webhook.signature';

describe('verifyMetaWebhookSignature', () => {
  const secret = 'test_meta_app_secret_123';
  const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });

  it('accepts a valid sha256 signature', () => {
    const hmac = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    expect(
      verifyMetaWebhookSignature({
        rawBody: payload,
        signatureHeader: `sha256=${hmac}`,
        appSecret: secret,
      })
    ).toBe(true);
  });

  it('rejects a tampered payload', () => {
    const hmac = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    expect(
      verifyMetaWebhookSignature({
        rawBody: payload + ' ',
        signatureHeader: `sha256=${hmac}`,
        appSecret: secret,
      })
    ).toBe(false);
  });

  it('rejects missing header, wrong prefix, or missing secret', () => {
    expect(
      verifyMetaWebhookSignature({
        rawBody: payload,
        signatureHeader: undefined,
        appSecret: secret,
      })
    ).toBe(false);

    expect(
      verifyMetaWebhookSignature({
        rawBody: payload,
        signatureHeader: 'md5=deadbeef',
        appSecret: secret,
      })
    ).toBe(false);

    expect(
      verifyMetaWebhookSignature({
        rawBody: payload,
        signatureHeader: 'sha256=' + '0'.repeat(64),
        appSecret: undefined,
      })
    ).toBe(false);
  });
});
