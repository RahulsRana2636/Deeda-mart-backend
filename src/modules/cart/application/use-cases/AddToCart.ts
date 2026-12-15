
import type { CartRepository } from '../ports/CartRepository.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface CartProductStockPort {
  getAvailableProductStock(productId: string): Promise<{
    id: string;
    name: string;
    availability: string;
    availableQuantity: number;
    trackInventory: boolean;
  } | null>;
}

export const createAddToCart = (
  repository: CartRepository,
  productStockPort?: CartProductStockPort,
) =>
  async (userId: string, productId: string, quantity: number = 1) => {
    if (!productId?.trim()) {
      throw new ValidationError('Product ID is required');
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new ValidationError('Quantity must be a positive integer');
    }

    let cart = await repository.findByUserId(userId);

    if (!cart) {
      cart = await repository.create(userId);
    }

    if (productStockPort) {
      const stock = await productStockPort.getAvailableProductStock(productId.trim());
      if (!stock) {
        throw new ValidationError('Product does not exist or is unavailable');
      }
      if (stock.availability === 'Out of Stock' || (stock.trackInventory && stock.availableQuantity <= 0)) {
        throw new ValidationError(`${stock.name} is currently out of stock`);
      }

      const existingCart = await repository.getCartWithItems(userId);
      const existingQty =
        existingCart?.items.find((i) => i.product_id === productId.trim())?.quantity ?? 0;
      const requestedTotal = existingQty + quantity;

      if (stock.trackInventory && requestedTotal > stock.availableQuantity) {
        throw new ValidationError(
          `Only ${stock.availableQuantity} unit(s) of ${stock.name} available in stock`,
        );
      }
    }

    return repository.addItem(cart.id, productId, quantity);
  };