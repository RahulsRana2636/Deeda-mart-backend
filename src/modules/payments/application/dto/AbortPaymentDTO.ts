export interface AbortPaymentInputDTO {
  orderId: string;
  userId: string;
  gatewayOrderId?: string;
}

export interface AbortPaymentOutputDTO {
  success: boolean;
  orderId: string;
  paymentAttemptId: string | null;
  orderStatus: string;
  paymentStatus: string;
  attemptStatus: string;
  message: string;
}
