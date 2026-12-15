export interface OrderItem {
  id: string;
  sellerOrderId: string;
  productId: string | null;
  productName: string;
  productSku?: string | null;
  productImageUrl?: string | null;
  selectedVariant: Record<string, unknown>;
  unitPrice: number;      // In minor units (paise)
  quantity: number;
  discountAmount: number; // In minor units (paise)
  taxAmount: number;      // In minor units (paise)
  lineTotal: number;      // In minor units (paise)
  currency: string;
  createdAt: Date;
}
