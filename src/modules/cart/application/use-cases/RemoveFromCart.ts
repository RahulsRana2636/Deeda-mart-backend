
import type { CartRepository } from '../ports/CartRepository.js';

export const createRemoveCartItem = (
    repository: CartRepository,
) =>
    async (userId: string, productId: string) => {
        if (!productId?.trim()) {
            throw new Error('Product ID is required');
        }

        const cart = await repository.findByUserId(userId);

        if (!cart) {
            throw new Error('Cart not found');
        }

        const removed = await repository.removeItem(
            cart.id,
            productId,
        );

        if (!removed) {
            throw new Error('Cart item not found');
        }

        return { productId, removed: true };
    };
