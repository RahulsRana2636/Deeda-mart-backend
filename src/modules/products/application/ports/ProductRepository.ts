import { Product, ProductModerationStatus } from '../../domain/entities/Product.js';
import { PaginatedResult, PaginationParams } from '../../../../shared/types/common.types.js';

export interface ProductImageInput {
  id?: string;
  image_url?: string;
  imageDataUri?: string;
  alt_text?: string | null;
  is_primary?: boolean;
  sort_order?: number;
}

export interface ProductImageRecord {
  id: string;
  product_id: string;
  media_asset_id?: string | null;
  image_url: string;
  public_id?: string | null;
  alt_text?: string | null;
  is_primary: boolean;
  sort_order: number;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  bytes?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface UpsertProductImageRow {
  media_asset_id?: string | null;
  image_url: string;
  public_id?: string | null;
  alt_text?: string | null;
  is_primary: boolean;
  sort_order: number;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  bytes?: number | null;
}

export interface CreateProductInput {
  name: string;
  sku?: string;
  price: number;
  quantity?: number;
  low_stock_threshold?: number;
  track_inventory?: boolean;
  brand?: string;
  brand_id?: string | null;
  description?: string;
  category?: string;
  category_id?: string | null;
  image_url?: string;
  images?: ProductImageInput[];
  color?: string[];
  size?: string[];
  weight?: number;
  height?: number;
  width?: number;
  depth?: number;
  discount_price?: number;
  availability?: 'In Stock' | 'Out of Stock';
  moderation_status?: ProductModerationStatus;
  owner_id?: string;
  shop_id?: string;
  hsn_code?: string | null;
  gst_rate?: number;
  tax_category?: 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
  is_tax_inclusive?: boolean;
}

export interface UpdateProductInput {
  name?: string;
  sku?: string;
  price?: number;
  quantity?: number;
  low_stock_threshold?: number;
  track_inventory?: boolean;
  brand?: string;
  brand_id?: string | null;
  description?: string;
  category?: string;
  category_id?: string | null;
  image_url?: string;
  images?: ProductImageInput[];
  color?: string[];
  size?: string[];
  weight?: number;
  height?: number;
  width?: number;
  depth?: number;
  discount_price?: number;
  availability?: 'In Stock' | 'Out of Stock';
  moderation_status?: ProductModerationStatus;
  moderation_notes?: string | null;
  is_deleted?: boolean;
  shop_id?: string;
  hsn_code?: string | null;
  gst_rate?: number;
  tax_category?: 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
  is_tax_inclusive?: boolean;
}

export interface ProductModerationLog {
  id: string;
  product_id: string;
  previous_status: string | null;
  new_status: string;
  actor_id: string | null;
  reason: string | null;
  notes: string | null;
  created_at: string;
}

export interface ProductRepository {
  create(data: CreateProductInput): Promise<any>;
  findAll(options?: { inStockOnly?: boolean }): Promise<any[]>;
  findById(id: string): Promise<any | null>;
  update(id: string, data: UpdateProductInput): Promise<any>;
  softDelete(id: string): Promise<any>;
  findByOwnerId(ownerId: string): Promise<any[]>;
  findPaginatedForAdmin(params: PaginationParams): Promise<PaginatedResult<any>>;
  countActive(): Promise<number>;
  findForModeration?(params: {
    page?: number;
    limit?: number;
    moderationStatus?: string;
    category?: string;
    brand?: string;
    shopId?: string;
    search?: string;
  }): Promise<{ items: any[]; total: number; page: number; limit: number; totalPages: number }>;
  moderateProduct?(params: {
    productId: string;
    actorId: string;
    decision: ProductModerationStatus;
    reason?: string | null;
    notes?: string | null;
  }): Promise<any>;
  bulkModerateProducts?(params: {
    productIds: string[];
    actorId: string;
    decision: ProductModerationStatus;
    reason?: string | null;
    notes?: string | null;
  }): Promise<number>;
  findModerationLogs?(productId: string): Promise<ProductModerationLog[]>;
  listProductImages?(productId: string): Promise<ProductImageRecord[]>;
  replaceProductImages?(productId: string, images: UpsertProductImageRow[]): Promise<ProductImageRecord[]>;
  addProductImage?(productId: string, image: UpsertProductImageRow): Promise<ProductImageRecord>;
  reorderProductImages?(productId: string, orderedImageIds: string[]): Promise<ProductImageRecord[]>;
  updateProductImage?(
    productId: string,
    imageId: string,
    patch: { is_primary?: boolean; alt_text?: string | null; sort_order?: number },
  ): Promise<ProductImageRecord>;
  deleteProductImage?(productId: string, imageId: string): Promise<ProductImageRecord | null>;
}
