import { DeliveryMode } from '../../shared/types';

export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WindowStatus {
  isOpen: boolean;
  recommendedMode: DeliveryMode;
  expiresAt: Date | null;
  remainingMs: number;
}

/**
 * Evaluates Meta's 24-hour WhatsApp Customer Service Window policy.
 * - Within 24h of the user's last inbound message: free-form messages are allowed.
 * - Outside 24h: an approved utility template message is required.
 */
export function evaluateCustomerServiceWindow(
  lastInboundAt: Date | null | undefined,
  now: Date = new Date()
): WindowStatus {
  if (!lastInboundAt) {
    return {
      isOpen: false,
      recommendedMode: 'template',
      expiresAt: null,
      remainingMs: 0,
    };
  }

  const expiresAtMs = lastInboundAt.getTime() + CUSTOMER_SERVICE_WINDOW_MS;
  const remainingMs = Math.max(0, expiresAtMs - now.getTime());
  const isOpen = remainingMs > 0;

  return {
    isOpen,
    recommendedMode: isOpen ? 'freeform' : 'template',
    expiresAt: new Date(expiresAtMs),
    remainingMs,
  };
}
