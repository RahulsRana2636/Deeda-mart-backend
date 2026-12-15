import type {
  PaymentTransaction,
  PaymentAttempt,
  TransactionLedgerEntry,
  TransactionType,
} from '../../domain/entities/PaymentTransaction.js';
import type { PaymentWebhookEvent, WebhookProcessingStatus } from '../../domain/entities/PaymentWebhookEvent.js';
import type { PaymentStatus, PaymentAttemptStatus } from '../../domain/entities/PaymentStatus.js';

export interface UpdateWebhookEventStatusOptions {
  errorMessage?: string;
  paymentId?: string | null;
  paymentAttemptId?: string | null;
  transactionId?: string | null;
}

export interface ConfirmPaymentAtomicParams {
  paymentAttemptId: string;
  gatewayPaymentId: string;
  gatewayOrderId: string;
  amount: number;
  currency: string;
  paymentMethod?: string | null;
  gatewayResponse?: Record<string, unknown>;
}

export interface ConfirmPaymentAtomicResult {
  success: boolean;
  isIdempotentReplay: boolean;
  orderId: string;
  paymentId: string;
  paymentAttemptId: string;
  transactionId: string;
  gatewayPaymentId: string;
  paymentStatus: string;
  orderStatus: string;
  paymentMethod: string | null;
  amount: number;
  currency: string;
  isOverpayment: boolean;
  paidAt?: string;
  message?: string;
}

export interface FailPaymentAttemptAtomicParams {
  paymentAttemptId: string;
  failureCode: string;
  failureMessage: string;
  gatewayPaymentId?: string | null;
  recordFailedTransaction?: boolean;
}

export interface FailPaymentAttemptAtomicResult {
  success: boolean;
  isIdempotentReplay: boolean;
  paymentAttemptId: string;
  attemptStatus: string;
  paymentStatus: string;
  orderPaymentStatus: string;
  orderStatus?: string;
  transactionId?: string | null;
  isStaleAttempt: boolean;
}

export interface RecordTimeoutRefundAtomicParams {
  paymentAttemptId: string;
  gatewayPaymentId: string;
  gatewayRefundId: string;
  refundStatus: string;
  amount: number;
  currency: string;
  paymentMethod?: string | null;
  reason?: string;
  gatewayResponse?: Record<string, unknown>;
}

export interface RecordTimeoutRefundAtomicResult {
  success: boolean;
  isIdempotentReplay: boolean;
  orderId: string;
  paymentId: string;
  paymentAttemptId: string;
  transactionId: string | null;
  captureTransactionId?: string | null;
  gatewayPaymentId: string;
  gatewayRefundId: string;
  paymentStatus: string;
  orderStatus: string;
  paymentMethod: string | null;
  message?: string;
}

export interface PaymentRepository {
  findPaymentById(id: string): Promise<PaymentTransaction | null>;
  findPaymentByOrderId(orderId: string): Promise<PaymentTransaction | null>;
  findPaymentByGatewayOrderId(gatewayOrderId: string): Promise<PaymentTransaction | null>;
  findPaymentByGatewayPaymentId?(gatewayPaymentId: string): Promise<PaymentTransaction | null>;
  findAttemptByGatewayOrderId(gatewayOrderId: string): Promise<PaymentAttempt | null>;
  findAttemptById(id: string): Promise<PaymentAttempt | null>;
  getLatestAttempt(paymentId: string): Promise<PaymentAttempt | null>;

  createPayment(payment: Omit<PaymentTransaction, 'id' | 'createdAt' | 'updatedAt'>): Promise<PaymentTransaction>;
  createPaymentAttempt(attempt: Omit<PaymentAttempt, 'id' | 'createdAt' | 'updatedAt'>): Promise<PaymentAttempt>;

  updatePaymentStatus(
    paymentId: string,
    status: PaymentStatus,
    updates?: Partial<PaymentTransaction>
  ): Promise<PaymentTransaction>;

  updateAttemptStatus(
    attemptId: string,
    status: PaymentAttemptStatus,
    updates?: Partial<PaymentAttempt>
  ): Promise<PaymentAttempt>;

  recordWebhookEvent(event: Omit<PaymentWebhookEvent, 'id' | 'createdAt'>): Promise<PaymentWebhookEvent>;
  findWebhookEvent(gateway: string, gatewayEventId: string): Promise<PaymentWebhookEvent | null>;
  findPendingWebhookEvents(gateway: string, limit?: number): Promise<PaymentWebhookEvent[]>;
  updateWebhookEventStatus(
    id: string,
    status: WebhookProcessingStatus,
    options?: UpdateWebhookEventStatusOptions | string,
  ): Promise<void>;

  createTransaction(
    entry: Omit<TransactionLedgerEntry, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<TransactionLedgerEntry>;
  findTransactionByGatewayId(
    gateway: string,
    gatewayTransactionId: string,
    type: TransactionType
  ): Promise<TransactionLedgerEntry | null>;

  confirmPaymentAtomically(
    params: ConfirmPaymentAtomicParams
  ): Promise<ConfirmPaymentAtomicResult>;
  failPaymentAttemptAtomically(
    params: FailPaymentAttemptAtomicParams
  ): Promise<FailPaymentAttemptAtomicResult>;
  recordTimeoutRefundAtomically?(
    params: RecordTimeoutRefundAtomicParams
  ): Promise<RecordTimeoutRefundAtomicResult>;

  findPaymentsForAdmin?(params: {
    page?: number;
    limit?: number;
    status?: string;
    gateway?: string;
    paymentMethod?: string;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<{
    items: Array<Record<string, unknown>>;
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>;
  findPaymentDetailForAdmin?(paymentId: string): Promise<Record<string, unknown> | null>;
  findWebhookEventsForAdmin?(params: {
    page?: number;
    limit?: number;
    status?: string;
    eventType?: string;
    search?: string;
  }): Promise<{
    items: PaymentWebhookEvent[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>;
  findWebhookEventById?(id: string): Promise<PaymentWebhookEvent | null>;
  getPaymentMonitoringMetrics?(params?: {
    dateFrom?: string;
    dateTo?: string;
  }): Promise<Record<string, unknown>>;
}
