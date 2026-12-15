import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import type {
  PaymentGatewayPort,
  CreateGatewayOrderParams,
  GatewayOrderResult,
  VerifyGatewaySignatureParams,
  ParsedWebhookEvent,
  GatewayPaymentDetails,
  RefundPaymentParams,
  GatewayRefundResult,
} from '../../application/ports/PaymentGatewayPort.js';
import { DomainError, ValidationError } from '../../../../shared/errors/DomainErrors.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface RazorpayGatewayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

export const createRazorpayPaymentGatewayAdapter = (
  config: RazorpayGatewayConfig,
  customClient?: Razorpay,
): PaymentGatewayPort => {
  const { keyId, keySecret, webhookSecret } = config;

  const client =
    customClient ||
    new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });

  return {
    async createOrder(params: CreateGatewayOrderParams): Promise<GatewayOrderResult> {
      try {
        const amountInPaise = Math.round(params.amount * 100);
        if (amountInPaise <= 0) {
          throw new ValidationError('Payment amount must be greater than zero');
        }

        const razorpayOrder = await client.orders.create({
          amount: amountInPaise,
          currency: params.currency || 'INR',
          receipt: params.receipt.slice(0, 40), // Razorpay receipt max length: 40 chars
          notes: params.notes || {},
        });

        if (!razorpayOrder || !razorpayOrder.id) {
          throw new DomainError('Razorpay order creation returned an invalid response');
        }

        return {
          gatewayOrderId: razorpayOrder.id,
          amount: Number(razorpayOrder.amount) / 100, // Normalized to standard INR
          currency: razorpayOrder.currency,
          keyId,
        };
      } catch (err: unknown) {
        if (err instanceof DomainError || err instanceof ValidationError) {
          throw err;
        }

        const message =
          (err as any)?.error?.description ||
          (err as any)?.message ||
          'Failed to create payment order with gateway';
        throw new DomainError(`Razorpay order creation failed: ${message}`);
      }
    },

    verifySignature(params: VerifyGatewaySignatureParams): boolean {
      const { gatewayOrderId, gatewayPaymentId, signature } = params;

      if (!gatewayOrderId || !gatewayPaymentId || !signature) {
        return false;
      }

      if (!keySecret) {
        throw new DomainError('RAZORPAY_KEY_SECRET is not configured for signature verification');
      }

      try {
        const expectedSignature = crypto
          .createHmac('sha256', keySecret)
          .update(`${gatewayOrderId}|${gatewayPaymentId}`)
          .digest('hex');

        const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
        const actualBuffer = Buffer.from(signature, 'utf8');

        if (expectedBuffer.length !== actualBuffer.length) {
          return false;
        }

        return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
      } catch {
        return false;
      }
    },

    verifyWebhookSignature(rawBody: string | Buffer, signatureHeader: string): boolean {
      if (!rawBody || !signatureHeader) {
        logger.warn('Webhook verification failed: rawBody or signatureHeader missing', {
          hasRawBody: !!rawBody,
          hasSignatureHeader: !!signatureHeader,
        });
        return false;
      }

      const trimmedSignature = signatureHeader.trim();

      // Razorpay webhook signatures are 64-character lowercase hexadecimal HMAC-SHA256 digests
      if (!/^[a-fA-F0-9]{64}$/.test(trimmedSignature)) {
        logger.warn('Webhook verification failed: malformed signature header format', {
          signatureLength: trimmedSignature.length,
        });
        return false;
      }

      if (!webhookSecret) {
        logger.error('RAZORPAY_WEBHOOK_SECRET is not configured in backend environment!');
        throw new DomainError(
          'RAZORPAY_WEBHOOK_SECRET is not configured for webhook signature verification',
        );
      }

      try {
        const payloadBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');

        const expectedSignature = crypto
          .createHmac('sha256', webhookSecret.trim())
          .update(payloadBuffer)
          .digest('hex');

        // Constant-time comparison: pre-hash both digests with SHA-256 to ensure exactly 32-byte buffers
        // and eliminate any buffer-length discrepancy or timing side-channel
        const expectedHash = crypto.createHash('sha256').update(expectedSignature, 'utf8').digest();
        const actualHash = crypto.createHash('sha256').update(trimmedSignature, 'utf8').digest();

        const matches = crypto.timingSafeEqual(expectedHash, actualHash);
        if (!matches) {
          logger.warn(
            'Webhook signature mismatch! The secret entered in Razorpay Dashboard does not match RAZORPAY_WEBHOOK_SECRET in backend/.env',
            {
              secretConfigured: webhookSecret.trim().substring(0, 4) + '***',
              expectedSigPrefix: expectedSignature.substring(0, 8) + '...',
              receivedSigPrefix: trimmedSignature.substring(0, 8) + '...',
            },
          );
        }
        return matches;
      } catch (err) {
        logger.error('Unexpected error during webhook signature verification', err);
        return false;
      }
    },

    parseWebhookEvent(rawBody: string | Buffer, eventIdHeader?: string): ParsedWebhookEvent {
      try {
        const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
        const parsed = JSON.parse(bodyString);

        // Header x-razorpay-event-id takes highest precedence for authoritative gateway event tracking
        const eventId =
          (eventIdHeader && eventIdHeader.trim() !== '') ? eventIdHeader.trim() :
          parsed?.event_id ||
          parsed?.id ||
          `event_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const eventType = parsed?.event || 'unknown';

        const paymentEntity = parsed?.payload?.payment?.entity;
        const orderEntity = parsed?.payload?.order?.entity;
        const refundEntity = parsed?.payload?.refund?.entity;

        const gatewayOrderId = paymentEntity?.order_id || orderEntity?.id;
        const gatewayPaymentId = paymentEntity?.id || refundEntity?.payment_id;
        const gatewayRefundId = refundEntity?.id;
        const refundNotes = refundEntity?.notes as Record<string, string> | undefined;
        const amount = paymentEntity?.amount || refundEntity?.amount || orderEntity?.amount;
        const currency = paymentEntity?.currency || refundEntity?.currency || orderEntity?.currency || 'INR';
        const status = refundEntity?.status || paymentEntity?.status || orderEntity?.status;
        const errorCode = paymentEntity?.error_code;
        const errorDescription = paymentEntity?.error_description;

        const method = paymentEntity?.method;

        return {
          eventId,
          eventType,
          gatewayOrderId,
          gatewayPaymentId,
          gatewayRefundId,
          refundNotes,
          amount: amount ? Number(amount) / 100 : undefined,
          currency,
          status,
          method,
          errorCode,
          errorDescription,
          payload: parsed,
        };
      } catch (err: unknown) {
        throw new ValidationError(
          `Unable to parse gateway webhook payload: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },

    async fetchPayment(gatewayPaymentId: string): Promise<GatewayPaymentDetails> {
      try {
        const payment = await client.payments.fetch(gatewayPaymentId);

        if (!payment || !payment.id) {
          throw new DomainError(`Payment details for ${gatewayPaymentId} not found at gateway`);
        }

        return {
          id: payment.id,
          orderId: payment.order_id,
          amount: Number(payment.amount) / 100,
          currency: payment.currency,
          status: payment.status,
          method: payment.method,
          email: payment.email ? String(payment.email) : undefined,
          contact: payment.contact ? String(payment.contact) : undefined,
        };
      } catch (err: unknown) {
        if (err instanceof DomainError) {
          throw err;
        }
        const message =
          (err as any)?.error?.description ||
          (err as any)?.message ||
          'Failed to retrieve payment from gateway';
        throw new DomainError(`Razorpay fetchPayment failed: ${message}`);
      }
    },

    async fetchOrderPayments(gatewayOrderId: string): Promise<GatewayPaymentDetails[]> {
      if (!gatewayOrderId || gatewayOrderId.trim() === '') {
        return [];
      }

      try {
        const res = await client.orders.fetchPayments(gatewayOrderId.trim());
        const items = Array.isArray(res?.items) ? res.items : [];

        return items.map((payment) => ({
          id: payment.id,
          orderId: payment.order_id,
          amount: Number(payment.amount) / 100,
          currency: payment.currency || 'INR',
          status: payment.status,
          method: payment.method,
          email: payment.email ? String(payment.email) : undefined,
          contact: payment.contact ? String(payment.contact) : undefined,
        }));
      } catch (err: unknown) {
        const message =
          (err as any)?.error?.description ||
          (err as any)?.message ||
          'Failed to retrieve order payments from gateway';
        throw new DomainError(`Razorpay fetchOrderPayments failed: ${message}`);
      }
    },

    async refundPayment(params: RefundPaymentParams): Promise<GatewayRefundResult> {
      const amountInPaise = Math.round(params.amount * 100);
      if (!params.gatewayPaymentId || params.gatewayPaymentId.trim() === '') {
        throw new ValidationError('Gateway payment ID is required to issue a refund');
      }
      if (amountInPaise <= 0) {
        throw new ValidationError('Refund amount must be greater than zero');
      }

      try {
        const refund = await client.payments.refund(params.gatewayPaymentId.trim(), {
          amount: amountInPaise,
          speed: 'normal',
          notes: params.notes || {},
        });

        if (!refund || !refund.id) {
          throw new DomainError('Razorpay refund returned an invalid response');
        }

        return {
          gatewayRefundId: refund.id,
          gatewayPaymentId: refund.payment_id || params.gatewayPaymentId.trim(),
          amount: Number(refund.amount) / 100,
          currency: refund.currency || 'INR',
          status: refund.status || 'processed',
          rawResponse: refund as unknown as Record<string, unknown>,
        };
      } catch (err: unknown) {
        if (err instanceof DomainError || err instanceof ValidationError) {
          throw err;
        }

        const message =
          (err as any)?.error?.description ||
          (err as any)?.message ||
          'Failed to create refund with gateway';
        throw new DomainError(`Razorpay refundPayment failed: ${message}`);
      }
    },

    async fetchRefund(gatewayRefundId: string): Promise<GatewayRefundResult> {
      if (!gatewayRefundId || gatewayRefundId.trim() === '') {
        throw new ValidationError('Gateway refund ID is required to fetch refund status');
      }

      try {
        const refund = await client.refunds.fetch(gatewayRefundId.trim());

        if (!refund || !refund.id) {
          throw new DomainError(`Refund details for ${gatewayRefundId} not found at gateway`);
        }

        return {
          gatewayRefundId: refund.id,
          gatewayPaymentId: refund.payment_id || '',
          amount: Number(refund.amount) / 100,
          currency: refund.currency || 'INR',
          status: refund.status || 'pending',
          rawResponse: refund as unknown as Record<string, unknown>,
        };
      } catch (err: unknown) {
        if (err instanceof DomainError || err instanceof ValidationError) {
          throw err;
        }

        const message =
          (err as any)?.error?.description ||
          (err as any)?.message ||
          'Failed to fetch refund status from gateway';
        throw new DomainError(`Razorpay fetchRefund failed: ${message}`);
      }
    },
  };
};
