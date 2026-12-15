
import type { CheckoutItem } from "./CheckoutItem.js";
import type { AppliedCouponPreviewDTO } from "../../../coupons/application/dto/CouponDTO.js";
import type { AppliedPromotionBreakdown } from "../../../promotions/domain/entities/Promotion.js";
import type { LoyaltyRedemptionPreview } from "../../../loyalty/domain/entities/Loyalty.js";

export type CheckoutSummary = {
  // Total before applying discounts.
  originalSubtotal: number;

  // Savings from product sale prices.
  productDiscount: number;

  // Savings from automatic promotions (Flash Sales, Festival Campaigns, Shop Promos, Product Offers, Bulk).
  promotionDiscount: number;

  // Savings from applied coupon.
  couponDiscount: number;

  // Savings from redeemed loyalty points.
  loyaltyDiscount: number;

  // Total savings (product + promotion + coupon + loyalty).
  discount: number;

  // Subtotal after applying all discounts.
  itemTotal: number;

  // Fixed delivery charge: ₹50.
  deliveryCharge: number;

  // Final amount payable.
  total: number;

  // Applied coupon details (null if none).
  appliedCoupon: AppliedCouponPreviewDTO | null;

  // Applied automatic promotions breakdown.
  appliedPromotions: AppliedPromotionBreakdown[];

  // Loyalty points preview & redemption state.
  loyalty: Omit<LoyaltyRedemptionPreview, "allocations"> | null;

  // Inline validation error if a requested couponCode could not be applied.
  couponError?: string | null;
};

export type CheckoutAddress = {
  id: string;
  recipientName: string;
  phone: string;
  houseBuilding: string;
 street: string | null;
  landmark: string | null;
  locality: string | null;
  village: string | null;
  city: string;
  district: string | null;
  state: string;
  postalCode: string;
  country: string;
};

export type CheckoutPreview = {
  items: CheckoutItem[];
  address: CheckoutAddress;
  summary: CheckoutSummary;
};


const roundPrice = (price: number): number =>
  Math.round((price + Number.EPSILON) * 100) / 100;

type CalculateItemPricingInput = {
  productId: string;
  shopId?: string;
  shopName?: string | null;
  category?: string | null;
  name: string;
  imageUrl: string | null;
  originalUnitPrice: number;
  discountPrice: number | null;
  quantity: number;
  availability?: "In Stock" | "Out of Stock";
};

export const calculateCheckoutItemPricing = (
  input: CalculateItemPricingInput
): CheckoutItem => {

    if (
        !Number.isFinite(input.originalUnitPrice) ||
        input.originalUnitPrice < 0
    ) {
        throw new Error("Invalid original product price");
    }

    if (
        input.discountPrice !== null &&
            (!Number.isFinite(input.discountPrice) || input.discountPrice < 0)
    ) {
        throw new Error("Invalid product discount price");
    }

    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
        throw new Error("Invalid product quantity");
    }
  const originalUnitPrice = roundPrice(input.originalUnitPrice);

  // Apply the discount whenever discountPrice is greater than zero.
  const unitPrice =
    input.discountPrice !== null && input.discountPrice > 0
      ? roundPrice(input.discountPrice)
      : originalUnitPrice;

  const subtotal = roundPrice(unitPrice * input.quantity);

  const originalSubtotal = roundPrice(
    originalUnitPrice * input.quantity
  );

  const discount = roundPrice(originalSubtotal - subtotal);

  return {
    productId: input.productId,
    ...(input.shopId ? { shopId: input.shopId } : {}),
    ...(input.shopName !== undefined ? { shopName: input.shopName } : {}),
    ...(input.category !== undefined ? { category: input.category } : {}),
    name: input.name,
    imageUrl: input.imageUrl,
    availability: input.availability || "In Stock",
    quantity: input.quantity,
    originalUnitPrice,
    unitPrice,
    subtotal,
    discount,
  };
};

export const calculateCheckoutSummary = (
  items: CheckoutItem[],
  options?: {
    appliedCoupon?: AppliedCouponPreviewDTO | null;
    couponError?: string | null;
    promotionDiscount?: number;
    appliedPromotions?: AppliedPromotionBreakdown[];
    loyaltyPreview?: Omit<LoyaltyRedemptionPreview, "allocations"> | null;
  },
): CheckoutSummary => {
  const originalSubtotal = roundPrice(
    items.reduce(
      (total, item) =>
        total + item.originalUnitPrice * item.quantity,
      0
    )
  );

  const productDiscount = roundPrice(
    items.reduce((total, item) => total + item.discount, 0)
  );

  const promotionDiscount = roundPrice(options?.promotionDiscount ?? 0);
  const appliedPromotions = options?.appliedPromotions ?? [];

  const appliedCoupon = options?.appliedCoupon ?? null;
  const couponDiscount = appliedCoupon ? roundPrice(appliedCoupon.discountAmount) : 0;

  const loyaltyDiscount = roundPrice(options?.loyaltyPreview?.loyaltyDiscountAmount ?? 0);
  const discount = roundPrice(
    productDiscount + promotionDiscount + couponDiscount + loyaltyDiscount,
  );

  const sellingSubtotal = roundPrice(
    items.reduce((total, item) => total + item.subtotal, 0)
  );

  const itemTotal = roundPrice(
    Math.max(0, sellingSubtotal - promotionDiscount - couponDiscount - loyaltyDiscount),
  );

  const deliveryCharge = 50;

  const total = roundPrice(itemTotal + deliveryCharge);

  return {
    originalSubtotal,
    productDiscount,
    promotionDiscount,
    couponDiscount,
    loyaltyDiscount,
    discount,
    itemTotal,
    deliveryCharge,
    total,
    appliedCoupon,
    appliedPromotions,
    loyalty: options?.loyaltyPreview ?? null,
    ...(options?.couponError ? { couponError: options.couponError } : {}),
  };
};