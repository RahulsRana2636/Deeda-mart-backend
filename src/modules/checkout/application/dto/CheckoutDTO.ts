import type { CheckoutPreview } from "../../domain/entities/Checkout.js";

// Data received from the frontend (addressId is optional, defaults to user's default address).
export type CheckoutPreviewRequestDTO = {
  addressId?: string;
  couponCode?: string;
  redeemLoyaltyPoints?: boolean;
  loyaltyPoints?: number;
};

// Data returned to the frontend.
export type CheckoutPreviewResponseDTO = CheckoutPreview;