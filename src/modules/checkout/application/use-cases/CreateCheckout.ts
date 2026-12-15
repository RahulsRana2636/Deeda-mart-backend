import type {
  CheckoutCartPort,
  CheckoutProductPort,
  CheckoutAddressPort,
  CheckoutCouponPort,
  CheckoutPromotionPort,
  CheckoutLoyaltyPort,
} from "../ports/CheckoutRepository.js";
import type { AppliedCouponPreviewDTO } from "../../../coupons/application/dto/CouponDTO.js";
import type { CouponEvaluationCartItem } from "../../../coupons/domain/entities/Coupon.js";
import type { AppliedPromotionsPreviewDTO } from "../../../promotions/application/dto/PromotionDTO.js";
import type { LoyaltyRedemptionPreview } from "../../../loyalty/domain/entities/Loyalty.js";

import type { CheckoutPreviewRequestDTO } from "../dto/CheckoutDTO.js";

import type {
  CheckoutPreview,
} from "../../domain/entities/Checkout.js";

import type { CheckoutItem } from "../../domain/entities/CheckoutItem.js";

import {
  calculateCheckoutItemPricing,
  calculateCheckoutSummary,
} from "../../domain/entities/Checkout.js";

import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../../../shared/errors/DomainErrors.js";

export interface PreviewCheckoutDependencies {
  cartRepository: CheckoutCartPort;
  productRepository: CheckoutProductPort;
  addressRepository: CheckoutAddressPort;
  couponPort?: CheckoutCouponPort;
  promotionPort?: CheckoutPromotionPort;
  loyaltyPort?: CheckoutLoyaltyPort;
}

export const createPreviewCheckout =
  ({
    cartRepository,
    productRepository,
    addressRepository,
    couponPort,
    promotionPort,
    loyaltyPort,
  }: PreviewCheckoutDependencies) =>
  async (
    userId: string,
    input: CheckoutPreviewRequestDTO
  ): Promise<CheckoutPreview> => {
    if (!userId) {
      throw new UnauthorizedError("Authentication required");
    }

    const validRequestedId =
      input?.addressId &&
      input.addressId !== "undefined" &&
      input.addressId !== "null"
        ? input.addressId.trim()
        : undefined;

    // Read cart items and requested address (if provided)
    const [cartItems, requestedAddress] = await Promise.all([
      cartRepository.getCartItems(userId),
      validRequestedId
        ? addressRepository.getAddressById(validRequestedId)
        : null,
    ]);

    if (validRequestedId) {
      if (!requestedAddress) {
        throw new NotFoundError("Requested delivery address does not exist");
      }
      if (requestedAddress.userId !== userId) {
        throw new ForbiddenError("Unauthorized delivery address: Address does not belong to this user");
      }
    }

    // If a specific address was requested and validated, use it; otherwise fall back to default address
    const address =
      requestedAddress ?? (await addressRepository.getDefaultAddressForUser(userId));

    if (!cartItems || cartItems.length === 0) {
      throw new ValidationError("Your cart is empty");
    }

    if (!address) {
      throw new NotFoundError(
        "No delivery address found. Please add an address to your account to proceed."
      );
    }

    const validationErrors: {
      productId: string;
      message: string;
    }[] = [];

    const checkoutItems: CheckoutItem[] = [];

    // Retrieve and validate every cart product.
    const products = await Promise.all(
      cartItems.map(async (cartItem) => {
        const product = await productRepository.getProductById(
          cartItem.productId
        );

        return { cartItem, product };
      })
    );

    for (const { cartItem, product } of products) {
      if (!Number.isInteger(cartItem.quantity) || cartItem.quantity <= 0) {
        validationErrors.push({
          productId: cartItem.productId,
          message: "Invalid cart quantity",
        });
      }

      if (!product) {
        validationErrors.push({
          productId: cartItem.productId,
          message: "Product does not exist or is unavailable",
        });

        continue;
      }

      if (product.availability !== "In Stock") {
        validationErrors.push({
          productId: product.id,
          message: "Product is out of stock",
        });

        continue;
      }

      if (product.quantity === null) {
        validationErrors.push({
          productId: product.id,
          message: "Product stock information is unavailable",
        });

        continue;
      }

      if (product.quantity < cartItem.quantity) {
        validationErrors.push({
          productId: product.id,
          message: `Only ${product.quantity} units are available`,
        });

        continue;
      }

      if (
        !Number.isInteger(cartItem.quantity) ||
        cartItem.quantity <= 0
      ) {
        continue;
      }

      checkoutItems.push(
        calculateCheckoutItemPricing({
          productId: product.id,
          shopId: product.shopId,
          shopName: product.shopName,
          category: product.category ?? null,
          name: product.name,
          imageUrl: product.imageUrl,
          originalUnitPrice: product.price,
          discountPrice: product.discountPrice,
          quantity: cartItem.quantity,
          availability: product.availability,
        })
      );
    }

    // Return all product validation errors together.
    if (validationErrors.length > 0) {
      throw new ValidationError(
        "Some cart items cannot be checked out",
        validationErrors
      );
    }

    // Tier 1 & Tier 2: Evaluate automatic promotions (Flash Sales, Campaigns, Shop Promos, Offers, Bulk)
    let promoPreview: AppliedPromotionsPreviewDTO | null = null;
    if (promotionPort) {
      promoPreview = await promotionPort.evaluatePromotionsForCart({
        userId,
        items: checkoutItems.map((it) => ({
          productId: it.productId,
          shopId: it.shopId || "",
          shopName: it.shopName ?? null,
          category: it.category ?? null,
          unitPrice: it.originalUnitPrice,
          discountPrice: it.unitPrice < it.originalUnitPrice ? it.unitPrice : null,
          quantity: it.quantity,
        })),
      });

      const allocMap = new Map(
        promoPreview.itemAllocations.map((a) => [a.productId, a]),
      );
      for (const item of checkoutItems) {
        const alloc = allocMap.get(item.productId);
        if (alloc) {
          item.promotionDiscount = alloc.promotionDiscount;
          item.promotionLabel = alloc.tier1Title || null;
        }
      }
    }

    const itemAllocMap = new Map(
      (promoPreview?.itemAllocations || []).map((a) => [a.productId, a]),
    );

    // Tier 3: Evaluate Coupon on post-promotion subtotals
    let appliedCoupon: AppliedCouponPreviewDTO | null = null;
    let couponError: string | null = null;
    const requestedCouponCode =
      input?.couponCode &&
      input.couponCode !== "undefined" &&
      input.couponCode !== "null"
        ? input.couponCode.trim().toUpperCase()
        : undefined;

    if (requestedCouponCode && couponPort) {
      try {
        const evalItems: CouponEvaluationCartItem[] = checkoutItems.map((it) => {
          const promoAlloc = itemAllocMap.get(it.productId);
          return {
            productId: it.productId,
            shopId: it.shopId || "",
            shopName: it.shopName ?? null,
            unitPrice: it.originalUnitPrice,
            discountPrice: it.unitPrice < it.originalUnitPrice ? it.unitPrice : null,
            quantity: it.quantity,
            ...(promoAlloc
              ? {
                  overrideSellingSubtotal: promoAlloc.postPromoSubtotal,
                  excludeFromCoupon: !promoAlloc.allowCouponStacking,
                }
              : {}),
          };
        });
        appliedCoupon = await couponPort.evaluateCouponForCart({
          userId,
          couponCode: requestedCouponCode,
          cartItems: evalItems,
        });
      } catch (err: unknown) {
        couponError =
          err instanceof Error ? err.message : "Coupon could not be applied";
      }
    }

    // Tier 4: Evaluate Loyalty Points Redemption & Pending Earn on post-coupon item totals
    let loyaltyPreview: Omit<LoyaltyRedemptionPreview, "allocations"> | null = null;
    if (loyaltyPort) {
      const couponAllocMap = new Map(
        (appliedCoupon?.allocations || []).map((a) => [a.productId, a.allocatedDiscount]),
      );
      const postCouponItems = checkoutItems.map((it) => {
        const promoAlloc = itemAllocMap.get(it.productId);
        const postPromo = promoAlloc ? promoAlloc.postPromoSubtotal : it.subtotal;
        const couponDisc = couponAllocMap.get(it.productId) ?? 0;
        return {
          productId: it.productId,
          shopId: it.shopId || "",
          postCouponSubtotal: Math.max(0, postPromo - couponDisc),
        };
      });

      const fullLoyalty = await loyaltyPort.evaluateLoyaltyForCheckout({
        userId,
        postCouponItems,
        redeemLoyaltyPoints: Boolean(input?.redeemLoyaltyPoints),
        requestedPoints: input?.loyaltyPoints ?? null,
      });
      const { allocations: _omit, ...restLoyalty } = fullLoyalty;
      loyaltyPreview = restLoyalty;
    }

    const summary = calculateCheckoutSummary(checkoutItems, {
      appliedCoupon,
      couponError,
      promotionDiscount: promoPreview?.totalPromotionDiscount ?? 0,
      appliedPromotions: promoPreview?.appliedPromotions ?? [],
      loyaltyPreview,
    });

    return {
      items: checkoutItems,
      address,
      summary,
    };
  };
