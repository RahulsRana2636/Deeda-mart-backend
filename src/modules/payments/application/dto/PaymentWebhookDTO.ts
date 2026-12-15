export interface PaymentWebhookInputDTO {
  rawBody: string | Buffer;
  signatureHeader: string;
  eventIdHeader?: string;
}

export interface PaymentWebhookOutputDTO {
  received: boolean;
  processed: boolean;
  eventId: string;
  eventType: string;
  message?: string;
}
