import type { CartRepository } from "../../../cart/application/ports/CartRepository.js";
import type { ProductRepository } from "../../../products/application/ports/ProductRepository.js";
import type { AddressRepository } from "../../../addresses/application/ports/AddressRepository.js";
import type {
  CheckoutCartPort,
  CheckoutProductPort,
  CheckoutAddressPort,
  CheckoutCouponPort,
  CheckoutPromotionPort,
  CheckoutLoyaltyPort,
} from "../../application/ports/CheckoutRepository.js";
import type { CheckoutAddress } from "../../domain/entities/Checkout.js";
import type { createValidateCoupon } from "../../../coupons/application/use-cases/CouponEvaluationUseCases.js";
import type { createEvaluatePromotionsForCart } from "../../../promotions/application/use-cases/PromotionDiscoveryUseCases.js";
import type { createEvaluateLoyaltyForOrderPreview } from "../../../loyalty/application/use-cases/LoyaltyUseCases.js";

export const createCheckoutCartAdapter = (
  cartRepository: CartRepository,
): CheckoutCartPort => ({
  getCartItems: async (userId: string) => {
    const cart = await cartRepository.getCartWithItems(userId);
    if (!cart) return null;

    return cart.items.map((item) => ({
      productId: item.product_id,
      quantity: item.quantity,
    }));
  },
});

export const createCheckoutProductAdapter = (
  productRepository: ProductRepository,
): CheckoutProductPort => ({
  getProductById: async (productId: string) => {
    const product = await productRepository.findById(productId);
    if (!product) return null;

    const shopRel = Array.isArray((product as any).shop)
      ? (product as any).shop[0]
      : (product as any).shop;

    return {
      id: product.id,
      shopId: product.shop_id ?? undefined,
      shopName: shopRel?.name ?? null,
      category: product.category ?? null,
      name: product.name,
      price: Number(product.price),
      discountPrice:
        product.discount_price == null
          ? null
          : Number(product.discount_price),
      imageUrl: product.image_url ?? null,
      availability: product.availability,
      quantity:
        product.available_quantity !== undefined && product.available_quantity !== null
          ? Number(product.available_quantity)
          : product.quantity == null
            ? null
            : Math.max(0, Number(product.quantity) - Number(product.reserved_quantity ?? 0)),
    };
  },
});

export const createCheckoutCouponAdapter = (
  validateCoupon: ReturnType<typeof createValidateCoupon>,
): CheckoutCouponPort => ({
  evaluateCouponForCart: async ({ userId, couponCode, cartItems }) => {
    return validateCoupon({
      userId,
      code: couponCode,
      cartItems,
    });
  },
});

export const createCheckoutPromotionAdapter = (
  evaluatePromotions: ReturnType<typeof createEvaluatePromotionsForCart>,
): CheckoutPromotionPort => ({
  evaluatePromotionsForCart: async ({ userId, items }) => {
    return evaluatePromotions({ userId, items });
  },
});

export const createCheckoutLoyaltyAdapter = (
  evaluateLoyalty: ReturnType<typeof createEvaluateLoyaltyForOrderPreview>,
): CheckoutLoyaltyPort => ({
  evaluateLoyaltyForCheckout: async ({
    userId,
    postCouponItems,
    redeemLoyaltyPoints,
    requestedPoints,
  }) => {
    return evaluateLoyalty({
      userId,
      postCouponItems,
      redeemLoyaltyPoints,
      requestedPoints,
    });
  },
});

const toCheckoutAddress = (address: any): CheckoutAddress => ({
  id: address.id,
  recipientName: address.recipientName,
  phone: address.phone,
  houseBuilding: address.houseBuilding,
  street: address.street,
  landmark: address.landmark,
  locality: address.locality,
  village: address.village,
  city: address.city,
  district: address.district,
  state: address.state,
  postalCode: address.postalCode,
  country: address.country,
});

export const createCheckoutAddressAdapter = (
  addressRepository: AddressRepository,
): CheckoutAddressPort => ({
  getAddressByIdForUser: async (userId: string, addressId: string) => {
    const address = await addressRepository.findByIdForUser(userId, addressId);
    if (!address) return null;
    return toCheckoutAddress(address);
  },

  getAddressById: async (addressId: string) => {
    const address = await addressRepository.findById(addressId);
    if (!address) return null;
    return {
      ...toCheckoutAddress(address),
      userId: address.userId,
    };
  },

  getDefaultAddressForUser: async (userId: string) => {
    const addresses = await addressRepository.findByUserId(userId);
    let defaultAddress = addresses.find((a) => a.isDefault);
    if (!defaultAddress && addresses.length > 0) {
      defaultAddress = addresses[0];
    }
    if (!defaultAddress) return null;
    return toCheckoutAddress(defaultAddress);
  },
});
