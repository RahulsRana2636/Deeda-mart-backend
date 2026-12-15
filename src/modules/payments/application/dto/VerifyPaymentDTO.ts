export interface VerifyPaymentInputDTO {
  orderId: string;
  userId: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  signature: string;
}

export interface VerifyPaymentOutputDTO {
  success: boolean;
  orderId: string;
  paymentId: string;
  gatewayPaymentId: string;
  paymentStatus: string;
  orderStatus: string;
  paymentMethod?: string | null;
  amount: number;
  message: string;
}
