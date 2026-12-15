export interface TimeoutPaymentInputDTO {
  orderId: string;
  userId: string;
  gatewayOrderId?: string;
  failureCode?: string;
  failureMessage?: string;
}

export interface TimeoutPaymentOutputDTO {
  success: boolean;
  orderId: string;
  paymentAttemptId: string | null;
  transactionId: string | null;
  refundId?: string | null;
  refundRequired?: boolean;
  orderStatus: string;
  paymentStatus: string;
  attemptStatus: string;
  message: string;
}
