import type { CheckoutAddress } from "../../domain/entities/Checkout.js";
import type { AppliedCouponPreviewDTO } from "../../../coupons/application/dto/CouponDTO.js";
import type { CouponEvaluationCartItem } from "../../../coupons/domain/entities/Coupon.js";
import type { AppliedPromotionsPreviewDTO } from "../../../promotions/application/dto/PromotionDTO.js";
import type { PromotionCartItemInput } from "../../../promotions/domain/entities/Promotion.js";
import type { LoyaltyRedemptionPreview } from "../../../loyalty/domain/entities/Loyalty.js";

export type CheckoutCartItem = {
  productId: string;
  quantity: number;
};

export type CheckoutProduct = {
  id: string;
  shopId?: string;
  shopName?: string | null;
  category?: string | null;
  name: string;
  price: number;
  discountPrice: number | null;
  imageUrl: string | null;
  availability: "In Stock" | "Out of Stock";
  quantity: number | null;
};

export interface CheckoutCartPort {
  getCartItems(userId: string): Promise<CheckoutCartItem[] | null>;
}

export interface CheckoutProductPort {
  getProductById(productId: string): Promise<CheckoutProduct | null>;
}

export interface CheckoutAddressPort {
  getAddressByIdForUser(
    userId: string,
    addressId: string
  ): Promise<CheckoutAddress | null>;
  getAddressById(
    addressId: string
  ): Promise<(CheckoutAddress & { userId: string }) | null>;
  getDefaultAddressForUser(
    userId: string
  ): Promise<CheckoutAddress | null>;
}

export interface CheckoutCouponPort {
  evaluateCouponForCart(params: {
    userId: string;
    couponCode: string;
    cartItems: CouponEvaluationCartItem[];
  }): Promise<AppliedCouponPreviewDTO>;
}

export interface CheckoutPromotionPort {
  evaluatePromotionsForCart(params: {
    userId: string;
    items: PromotionCartItemInput[];
  }): Promise<AppliedPromotionsPreviewDTO>;
}

export interface CheckoutLoyaltyPort {
  evaluateLoyaltyForCheckout(params: {
    userId: string;
    postCouponItems: Array<{ productId: string; shopId: string; postCouponSubtotal: number }>;
    redeemLoyaltyPoints: boolean;
    requestedPoints?: number | null;
  }): Promise<LoyaltyRedemptionPreview>;
}
