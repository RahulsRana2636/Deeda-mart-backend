import type { PaymentMethod } from '../../domain/entities/PaymentTransaction.js';

export interface InitiatePaymentInputDTO {
  orderId: string;
  userId: string;
  idempotencyKey?: string;
  paymentMethod?: PaymentMethod | null;
}

export interface InitiatePaymentOutputDTO {
  paymentId: string;
  attemptId: string;
  gatewayOrderId: string;
  amount: number;       // In standard INR
  currency: string;     // 'INR'
  keyId: string;        // Razorpay public key for frontend checkout
  orderNumber: string;
  attemptNumber: number;
}
