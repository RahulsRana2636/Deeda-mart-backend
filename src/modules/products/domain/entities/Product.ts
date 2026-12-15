import { ValidationError } from '../../../../shared/errors/DomainErrors.js';
import {
  isValidGstRate,
  isValidHsnCode,
} from '../../../documents/domain/services/IndianGstRegistry.js';

export type ProductAvailability = 'In Stock' | 'Out of Stock';
export type ProductModerationStatus = 'pending' | 'approved' | 'rejected' | 'flagged';

export interface ProductImage {
  id: string;
  productId: string;
  mediaAssetId?: string | null;
  imageUrl: string;
  publicId?: string | null;
  altText?: string | null;
  isPrimary: boolean;
  sortOrder: number;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  bytes?: number | null;
  createdAt?: string;
}

export const MAX_PRODUCT_IMAGES = 10;

export interface Product {
  id?: string;
  name: string;
  sku?: string;
  hsnCode?: string;
  gstRate?: number;
  taxCategory?: 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
  isTaxInclusive?: boolean;
  price: number;
  quantity: number;
  reservedQuantity?: number;
  availableQuantity?: number;
  lowStockThreshold?: number;
  trackInventory?: boolean;
  brand?: string;
  brandId?: string | null;
  description?: string;
  category?: string;
  categoryId?: string | null;
  imageUrl?: string;
  images?: ProductImage[];
  color?: string[];
  size?: string[];
  weight?: number;
  height?: number;
  width?: number;
  depth?: number;
  discount_price?: number;
  availability?: ProductAvailability;
  moderationStatus?: ProductModerationStatus;
  moderationNotes?: string | null;
  moderatedBy?: string | null;
  moderatedAt?: Date | null;
  isDeleted?: boolean;
  ownerId?: string;
  shopId?: string;
  shop_id?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const validateProductInput = (product: {
  name?: string;
  price?: number;
  quantity?: number;
  discount_price?: number;
  availability?: string;
  low_stock_threshold?: number;
  hsn_code?: string | null;
  gst_rate?: number | null;
  tax_category?: string | null;
}): void => {
  if (!product.name || product.name.trim() === '') {
    throw new ValidationError('Product name is required');
  }
  if (product.price === undefined || product.price === null || product.price <= 0) {
    throw new ValidationError('Product price must be greater than 0');
  }
  if (product.discount_price !== undefined && product.discount_price !== null) {
    if (product.discount_price < 0) {
      throw new ValidationError('Discount price cannot be negative');
    }
    if (product.discount_price > product.price) {
      throw new ValidationError('Discount price cannot be greater than retail price');
    }
  }
  if (product.quantity !== undefined && product.quantity !== null) {
    if (product.quantity < 0 || !Number.isInteger(product.quantity)) {
      throw new ValidationError('Product quantity must be a non-negative integer');
    }
    if (product.quantity === 0 && product.availability === 'In Stock') {
      throw new ValidationError("Product cannot be marked 'In Stock' when quantity is 0");
    }
  }
  if (product.availability && product.availability !== 'In Stock' && product.availability !== 'Out of Stock') {
    throw new ValidationError("Product availability must be either 'In Stock' or 'Out of Stock'");
  }
  if (product.low_stock_threshold !== undefined && product.low_stock_threshold !== null) {
    if (!Number.isInteger(product.low_stock_threshold) || product.low_stock_threshold < 0) {
      throw new ValidationError('Low-stock threshold must be a non-negative integer');
    }
  }
  if (product.hsn_code !== undefined && product.hsn_code !== null && String(product.hsn_code).trim() !== '') {
    if (!isValidHsnCode(String(product.hsn_code))) {
      throw new ValidationError('HSN code must be 4, 6, or 8 digits');
    }
  }
  if (product.gst_rate !== undefined && product.gst_rate !== null) {
    const rate = Number(product.gst_rate);
    if (!Number.isFinite(rate) || !isValidGstRate(rate)) {
      throw new ValidationError('GST rate must be one of: 0, 0.25, 3, 5, 12, 18, 28');
    }
  }
  if (product.tax_category !== undefined && product.tax_category !== null) {
    if (!['taxable', 'exempt', 'nil_rated', 'non_gst'].includes(product.tax_category)) {
      throw new ValidationError('tax_category must be taxable, exempt, nil_rated, or non_gst');
    }
  }
};
