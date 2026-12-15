import type { PaymentStatus, PaymentAttemptStatus } from './PaymentStatus.js';

export type PaymentMethod =
  | 'upi'
  | 'card'
  | 'netbanking'
  | 'wallet'
  | 'emi'
  | 'cod';

export interface PaymentTransaction {
  id: string;
  orderId: string;
  userId: string;
  gateway: string;
  gatewayOrderId: string | null;
  gatewayPaymentId: string | null;
  paymentMethod?: PaymentMethod | null;
  amount: number;       // In standard INR
  currency: string;     // 'INR'
  status: PaymentStatus;
  attemptNumber: number;
  failureReason: string | null;
  paidAt: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentAttempt {
  id: string;
  paymentId: string;
  amount: number;       // In standard INR
  currency: string;
  attemptNumber: number;
  gateway: string;
  gatewayOrderId: string | null;
  gatewayPaymentId: string | null;
  paymentMethod?: PaymentMethod | null;
  status: PaymentAttemptStatus;
  failureCode: string | null;
  failureMessage: string | null;
  idempotencyKey: string;
  gatewayResponse: Record<string, unknown>;
  initiatedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TransactionType = 'authorization' | 'capture' | 'refund' | 'void' | 'adjustment';
export type TransactionStatus = 'pending' | 'succeeded' | 'failed';

export interface TransactionLedgerEntry {
  id: string;
  paymentId: string;
  currency: string;
  paymentAttemptId?: string | null;
  gateway: string;
  gatewayTransactionId?: string | null;
  type: TransactionType;
  status: TransactionStatus;
  amount: number;       // In standard INR
  idempotencyKey?: string | null;
  gatewayResponse?: Record<string, unknown>;
  failureCode?: string | null;
  failureMessage?: string | null;
  notes?: string | null;
  processedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}
