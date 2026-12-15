
import type { CartRepository } from '../ports/CartRepository.js';
import type { CartProductStockPort } from './AddToCart.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export const createUpdateCartItemQuantity = (
    repository: CartRepository,
    productStockPort?: CartProductStockPort,
) =>
    async (
        userId: string,
        productId: string,
        quantity: number,
    ) => {
        if (!Number.isInteger(quantity) || quantity < 1) {
            throw new ValidationError('Quantity must be a positive integer');
        }

        const cart = await repository.findByUserId(userId);

        if (!cart) {
            throw new ValidationError('Cart not found');
        }

        if (productStockPort) {
            const stock = await productStockPort.getAvailableProductStock(productId.trim());
            if (!stock) {
                throw new ValidationError('Product does not exist or is unavailable');
            }
            if (stock.availability === 'Out of Stock' || (stock.trackInventory && stock.availableQuantity <= 0)) {
                throw new ValidationError(`${stock.name} is currently out of stock`);
            }
            if (stock.trackInventory && quantity > stock.availableQuantity) {
                throw new ValidationError(
                    `Only ${stock.availableQuantity} unit(s) of ${stock.name} available in stock`,
                );
            }
        }

        const item = await repository.updateItemQuantity(
            cart.id,
            productId,
            quantity,
        );

        if (!item) {
            throw new ValidationError('Cart item not found');
        }

        return item;
    };
