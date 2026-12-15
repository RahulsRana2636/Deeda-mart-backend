export interface OrderPaymentDetails {
  orderId: string;
  orderNumber: string;
  userId: string;
  grandTotal: number;   // In integer paise
  currency: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string | null;
  customerName?: string;
  customerPhone?: string | null;
}

export interface OrderPaymentPort {
  /**
   * Retrieves order details and validates that it belongs to the user and is awaiting payment.
   */
  getOrderForPayment(orderId: string, userId: string): Promise<OrderPaymentDetails>;

  /**
   * Atomically transitions the order to paid/confirmed upon verified payment capture.
   */
  confirmOrderPayment(orderId: string, paymentTransactionId: string): Promise<void>;

  /**
   * Updates the order payment status to failed upon payment error.
   */
  failOrderPayment(orderId: string, reason?: string): Promise<void>;
}
