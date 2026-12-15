import type { CartRepository } from '../ports/CartRepository.js';
import type { CartWithItems } from '../../domain/entities/Cart.js';

export const createGetCart = (repository: CartRepository) =>
  async (userId: string): Promise<CartWithItems> => {
    let cart = await repository.getCartWithItems(userId);

    if (!cart) {
      const newCart = await repository.create(userId);
      return {
        ...newCart,
        items: [],
      };
    }

    return cart;
  };
