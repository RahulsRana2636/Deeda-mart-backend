
import type { CartRepository } from '../ports/CartRepository.js';

export const createGetCartSummary = (
  repository: CartRepository,
) =>
  async (userId: string) => {
    const cart = await repository.getCartWithItems(userId);

    const items = cart?.items ?? [];

    let totalQuantity = 0;
    let subtotal = 0;
    let total = 0;

    for (const item of items) {
      const quantity = Number(item.quantity);
      const price = Number(item.product?.price ?? 0);
      const discountPrice = Number(
        item.product?.discount_price ?? 0,
      );

      // Use the discount only when it is a valid lower price.
      const effectivePrice =
        discountPrice > 0 && discountPrice < price
          ? discountPrice
          : price;

      totalQuantity += quantity;
      subtotal += price * quantity;
      total += effectivePrice * quantity;
    }

    const roundMoney = (value: number) =>
      Math.round((value + Number.EPSILON) * 100) / 100;

    return {
      cartId: cart?.id ?? null,
      totalItems: items.length,
      totalQuantity,
      subtotal: roundMoney(subtotal),
      discountTotal: roundMoney(subtotal - total),
      total: roundMoney(total),
    };
  };
