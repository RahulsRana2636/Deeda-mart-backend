export type EmailStatus = 'pending' | 'processing' | 'sent' | 'failed' | 'dead_letter';

export type RecipientRole = 'customer' | 'shopkeeper' | 'wholesaler' | 'admin';

export interface EmailJob {
  id: string;
  eventName: string;
  recipientEmail: string;
  recipientRole: RecipientRole;
  templateName: string;
  subject: string;
  payload: Record<string, unknown>;
  status: EmailStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string;
  provider: string;
  providerMessageId: string | null;
  lastError: string | null;
  idempotencyKey: string | null;
  correlationId: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const BACKOFF_MINUTES = [1, 5, 15, 60, 240];

/**
 * Computes exponential backoff timestamp for email retry attempts.
 * Attempt 1 -> +1m, Attempt 2 -> +5m, Attempt 3 -> +15m, Attempt 4 -> +60m, Attempt 5+ -> +240m.
 */
export const calculateNextRetryAt = (attempts: number, now: Date = new Date()): string => {
  const index = Math.min(Math.max(0, attempts - 1), BACKOFF_MINUTES.length - 1);
  const delayMs = BACKOFF_MINUTES[index] * 60 * 1000;
  return new Date(now.getTime() + delayMs).toISOString();
};
