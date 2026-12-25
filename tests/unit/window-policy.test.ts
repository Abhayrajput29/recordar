import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_SERVICE_WINDOW_MS,
  evaluateCustomerServiceWindow,
} from '../../src/modules/whatsapp/window-policy';

describe('evaluateCustomerServiceWindow', () => {
  it('returns freeform when last inbound message is within 24 hours', () => {
    const now = new Date('2026-12-24T12:00:00Z');
    const lastInbound = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const result = evaluateCustomerServiceWindow(lastInbound, now);
    expect(result.isOpen).toBe(true);
    expect(result.recommendedMode).toBe('freeform');
    expect(result.remainingMs).toBeGreaterThan(0);
  });

  it('returns template when last inbound message is older than 24 hours or null', () => {
    const now = new Date('2026-12-24T12:00:00Z');
    const expired = new Date(now.getTime() - CUSTOMER_SERVICE_WINDOW_MS - 1000);
    expect(evaluateCustomerServiceWindow(expired, now).recommendedMode).toBe('template');
    expect(evaluateCustomerServiceWindow(null, now).isOpen).toBe(false);
    expect(evaluateCustomerServiceWindow(null, now).recommendedMode).toBe('template');
  });
});
