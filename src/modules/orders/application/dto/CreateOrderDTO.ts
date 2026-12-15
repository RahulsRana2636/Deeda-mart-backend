export interface CreateOrderRequestDTO {
  shippingAddressId: string;
  paymentMethod?: string;
  notes?: string;
  buyerGstin?: string;
  buyerBusinessName?: string;
  couponCode?: string;
  redeemLoyaltyPoints?: boolean;
  loyaltyPoints?: number;
}

export interface CreateOrderInputDTO {
  userId: string;
  shippingAddressId: string;
  idempotencyKey: string;
  paymentMethod?: string;
  notes?: string;
  buyerGstin?: string;
  buyerBusinessName?: string;
  couponCode?: string;
  redeemLoyaltyPoints?: boolean;
  loyaltyPoints?: number;
}
