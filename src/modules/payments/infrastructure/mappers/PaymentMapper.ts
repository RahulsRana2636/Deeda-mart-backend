import type {
  PaymentTransaction,
  PaymentAttempt,
  PaymentMethod,
  TransactionLedgerEntry,
  TransactionType,
  TransactionStatus,
} from '../../domain/entities/PaymentTransaction.js';
import type { PaymentStatus, PaymentAttemptStatus } from '../../domain/entities/PaymentStatus.js';
import type {
  PaymentWebhookEvent,
  WebhookProcessingStatus,
} from '../../domain/entities/PaymentWebhookEvent.js';

export class PaymentMapper {
  static toPaymentTransaction(row: any): PaymentTransaction {
    return {
      id: row.id,
      orderId: row.order_id,
      userId: row.user_id,
      gateway: row.gateway,
      gatewayOrderId: row.gateway_order_id ?? null,
      gatewayPaymentId: row.gateway_payment_id ?? null,
      paymentMethod: (row.payment_method as PaymentMethod) ?? null,
      amount: Number(row.amount),
      currency: row.currency || 'INR',
      status: row.status as PaymentStatus,
      attemptNumber: Number(row.attempt_number ?? 1),
      failureReason: row.failure_reason ?? null,
      paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
      metadata: row.metadata || {},
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  static toPaymentAttempt(row: any): PaymentAttempt {
    return {
      id: row.id,
      paymentId: row.payment_id,
      amount: Number(row.amount),
      currency: row.currency || 'INR',
      attemptNumber: Number(row.attempt_number),
      gateway: row.gateway,
      gatewayOrderId: row.gateway_order_id ?? null,
      gatewayPaymentId: row.gateway_payment_id ?? null,
      paymentMethod: (row.payment_method as PaymentMethod) ?? null,
      status: row.status as PaymentAttemptStatus,
      failureCode: row.failure_code ?? null,
      failureMessage: row.failure_message ?? null,
      idempotencyKey: row.idempotency_key,
      gatewayResponse: row.gateway_response || {},
      initiatedAt: row.initiated_at ? new Date(row.initiated_at).toISOString() : null,
      completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  static toWebhookEvent(row: any): PaymentWebhookEvent {
    return {
      id: row.id,
      gateway: row.gateway,
      gatewayEventId: row.gateway_event_id,
      eventType: row.event_type,
      paymentId: row.payment_id ?? null,
      paymentAttemptId: row.payment_attempt_id ?? null,
      transactionId: row.transaction_id ?? null,
      signatureVerified: Boolean(row.signature_verified),
      processingStatus: row.processing_status as WebhookProcessingStatus,
      payload: row.payload || {},
      rawBody: row.raw_body ?? null,
      processingAttempts: Number(row.processing_attempts ?? 0),
      errorMessage: row.error_message ?? null,
      receivedAt: new Date(row.received_at).toISOString(),
      processedAt: row.processed_at ? new Date(row.processed_at).toISOString() : null,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  static toTransactionLedgerEntry(row: any): TransactionLedgerEntry {
    return {
      id: row.id,
      paymentId: row.payment_id,
      paymentAttemptId: row.payment_attempt_id ?? null,
      currency: row.currency || 'INR',
      gateway: row.gateway,
      gatewayTransactionId: row.gateway_transaction_id ?? null,
      type: row.type as TransactionType,
      status: row.status as TransactionStatus,
      amount: Number(row.amount),
      idempotencyKey: row.idempotency_key ?? null,
      gatewayResponse: row.gateway_response || {},
      failureCode: row.failure_code ?? null,
      failureMessage: row.failure_message ?? null,
      notes: row.notes ?? null,
      processedAt: row.processed_at ? new Date(row.processed_at).toISOString() : null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }
}
