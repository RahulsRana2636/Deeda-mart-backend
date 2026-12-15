import type { SupabaseClient } from '@supabase/supabase-js';
import type { Cart, CartItem, CartWithItems, CartItemWithProduct } from '../../domain/entities/Cart.js';
import type { CartRepository } from '../../application/ports/CartRepository.js';

export const createSupabaseCartRepository = (
  supabase: SupabaseClient,
): CartRepository => ({
  async findByUserId(userId: string): Promise<Cart | null> {
    const { data, error } = await supabase
      .from('carts')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw new Error(error.message);

    return data as Cart | null;
  },

  async getCartWithItems(userId: string): Promise<CartWithItems | null> {
    const { data: cart, error: cartError } = await supabase
      .from('carts')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (cartError) throw new Error(cartError.message);
    if (!cart) return null;

    const { data: items, error: itemsError } = await supabase
      .from('cart_items')
      .select(`
        id,
        cart_id,
        product_id,
        quantity,
        created_at,
        updated_at,
        product:products (
          id,
          shop_id,
          name,
          price,
          discount_price,
          image_url,
          availability,
          quantity,
          reserved_quantity,
          available_quantity,
          low_stock_threshold,
          shop:shops (id, name)
        )
      `)
      .eq('cart_id', cart.id)
      .order('created_at', { ascending: true });

    if (itemsError) throw new Error(itemsError.message);

    return {
      ...(cart as Cart),
      items: ((items || []) as any[]).map((row) => ({
        ...row,
        product: row.product
          ? {
              ...row.product,
              quantity:
                row.product.available_quantity !== undefined && row.product.available_quantity !== null
                  ? Number(row.product.available_quantity)
                  : Math.max(0, Number(row.product.quantity ?? 0) - Number(row.product.reserved_quantity ?? 0)),
              on_hand_quantity: Number(row.product.quantity ?? 0),
              reserved_quantity: Number(row.product.reserved_quantity ?? 0),
              available_quantity:
                row.product.available_quantity !== undefined && row.product.available_quantity !== null
                  ? Number(row.product.available_quantity)
                  : Math.max(0, Number(row.product.quantity ?? 0) - Number(row.product.reserved_quantity ?? 0)),
            }
          : row.product,
      })) as unknown as CartItemWithProduct[],
    };
  },

  async create(userId: string): Promise<Cart> {
    const { data, error } = await supabase
      .from('carts')
      .insert({ user_id: userId })
      .select('*')
      .single();

    if (error) throw new Error(error.message);

    return data as Cart;
  },

  async addItem(cartId: string, productId: string, quantity: number): Promise<CartItem> {
    const { data: existing, error: findError } = await supabase
      .from('cart_items')
      .select('id, quantity')
      .eq('cart_id', cartId)
      .eq('product_id', productId)
      .maybeSingle();

    if (findError) throw new Error(findError.message);

    if (existing) {
      const { data, error } = await supabase
        .from('cart_items')
        .update({
          quantity: existing.quantity + quantity,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select('*')
        .single();

      if (error) throw new Error(error.message);

      return data as CartItem;
    }

    const { data, error } = await supabase
      .from('cart_items')
      .insert({
        cart_id: cartId,
        product_id: productId,
        quantity,
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message);

    return data as CartItem;
  },
  
async updateItemQuantity(
  cartId: string,
  productId: string,
  quantity: number,
): Promise<CartItem | null> {
  const { data, error } = await supabase
    .from('cart_items')
    .update({
      quantity,
      updated_at: new Date().toISOString(),
    })
    .eq('cart_id', cartId)
    .eq('product_id', productId)
    .select('*')
    .maybeSingle();

  if (error) throw new Error(error.message);

  return data as CartItem | null;
},

async removeItem(
  cartId: string,
  productId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from('cart_items')
    .delete()
    .eq('cart_id', cartId)
    .eq('product_id', productId)
    .select('id');

  if (error) throw new Error(error.message);

  return (data?.length ?? 0) > 0;
},

async clearItems(cartId: string): Promise<void> {
  const { error } = await supabase
    .from('cart_items')
    .delete()
    .eq('cart_id', cartId);

  if (error) throw new Error(error.message);
},

});