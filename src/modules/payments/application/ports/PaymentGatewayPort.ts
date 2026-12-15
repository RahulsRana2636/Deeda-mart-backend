export interface CreateGatewayOrderParams {
  receipt: string;
  amount: number;       // In integer paise
  currency: string;     // 'INR'
  notes?: Record<string, string>;
}

export interface GatewayOrderResult {
  gatewayOrderId: string;
  amount: number;
  currency: string;
  keyId: string;        // Public key to pass to client
}

export interface VerifyGatewaySignatureParams {
  gatewayOrderId: string;
  gatewayPaymentId: string;
  signature: string;
}

export interface ParsedWebhookEvent {
  eventId: string;
  eventType: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  gatewayRefundId?: string;
  refundNotes?: Record<string, string>;
  amount?: number;
  currency?: string;
  status?: string;
  method?: string;
  errorCode?: string;
  errorDescription?: string;
  payload: Record<string, unknown>;
}

export interface GatewayPaymentDetails {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: string;
  method?: string;
  email?: string;
  contact?: string;
}

export interface RefundPaymentParams {
  gatewayPaymentId: string;
  amount: number; // In standard INR
  notes?: Record<string, string>;
}

export interface GatewayRefundResult {
  gatewayRefundId: string;
  gatewayPaymentId: string;
  amount: number; // In standard INR
  currency: string;
  status: string;
  rawResponse?: Record<string, unknown>;
}

export interface PaymentGatewayPort {
  /**
   * Creates an order with the external gateway (e.g. Razorpay Orders API).
   */
  createOrder(params: CreateGatewayOrderParams): Promise<GatewayOrderResult>;

  /**
   * Cryptographically verifies the checkout callback signature using the gateway secret.
   */
  verifySignature(params: VerifyGatewaySignatureParams): boolean;

  /**
   * Cryptographically verifies the incoming webhook payload using the webhook secret.
   */
  verifyWebhookSignature(rawBody: string | Buffer, signatureHeader: string): boolean;

  /**
   * Parses the webhook payload into a normalized gateway event structure.
   */
  parseWebhookEvent(rawBody: string | Buffer, eventIdHeader?: string): ParsedWebhookEvent;

  /**
   * Fetches payment details from the gateway by payment ID.
   */
  fetchPayment(gatewayPaymentId: string): Promise<GatewayPaymentDetails>;

  /**
   * Fetches all payment attempts recorded at the gateway for a gateway order ID.
   */
  fetchOrderPayments?(gatewayOrderId: string): Promise<GatewayPaymentDetails[]>;

  /**
   * Initiates a refund at the gateway for a captured payment.
   */
  refundPayment?(params: RefundPaymentParams): Promise<GatewayRefundResult>;

  /**
   * Fetches latest status of a gateway refund by gateway refund ID.
   */
  fetchRefund?(gatewayRefundId: string): Promise<GatewayRefundResult>;
}
