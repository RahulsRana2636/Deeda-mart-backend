export type CheckoutItem = {
  productId: string;
  shopId?: string;
  shopName?: string | null;
  category?: string | null;
  name: string;
  imageUrl: string | null;
  availability?: "In Stock" | "Out of Stock";

  quantity: number;

  // Product prices in rupees.
  originalUnitPrice: number;
  unitPrice: number;

  // Effective selling price × quantity.
  subtotal: number;

  // Savings per item × quantity.
  discount: number;

  // Automatic promotion discount applied to this item.
  promotionDiscount?: number;
  promotionLabel?: string | null;
};