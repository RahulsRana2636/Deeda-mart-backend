
import type {
  Cart,
  CartItem,
  CartWithItems,
} from '../../domain/entities/Cart.js';

export interface CartRepository {
  findByUserId(userId: string): Promise<Cart | null>;
  getCartWithItems(userId: string): Promise<CartWithItems | null>;
  create(userId: string): Promise<Cart>;
  addItem(
    cartId: string,
    productId: string,
    quantity: number,
  ): Promise<CartItem>;

  updateItemQuantity(
    cartId: string,
    productId: string,
    quantity: number,
  ): Promise<CartItem | null>;

  removeItem(
    cartId: string,
    productId: string,
  ): Promise<boolean>;

  clearItems(cartId: string): Promise<void>;
}
