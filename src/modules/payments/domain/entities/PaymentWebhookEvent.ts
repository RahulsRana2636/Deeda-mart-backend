export type WebhookProcessingStatus =
  | 'received'
  | 'processing'
  | 'processed'
  | 'failed'
  | 'ignored';

export interface PaymentWebhookEvent {
  id: string;
  gateway: string;
  gatewayEventId: string;
  eventType: string;
  paymentId: string | null;
  paymentAttemptId: string | null;
  transactionId: string | null;
  signatureVerified: boolean;
  processingStatus: WebhookProcessingStatus;
  payload: Record<string, unknown>;
  rawBody: string | null;
  processingAttempts: number;
  errorMessage: string | null;
  receivedAt: string;
  processedAt: string | null;
  createdAt: string;
}
