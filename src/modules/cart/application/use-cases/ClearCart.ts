import type { CartRepository } from '../ports/CartRepository.js';

export const createClearCart = (repository: CartRepository) =>
  async (userId: string): Promise<void> => {
    const cart = await repository.findByUserId(userId);

    // An existing empty cart is not required to clear successfully.
    if (!cart) return;

    await repository.clearItems(cart.id);
  };
