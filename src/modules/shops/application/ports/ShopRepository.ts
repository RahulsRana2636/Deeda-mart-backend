import type { ShopKycDocument, ShopVerificationStatus } from '../../domain/entities/Shop.js';

export interface ShopGalleryImageInput {
  id?: string;
  image_url?: string;
  imageDataUri?: string;
  alt_text?: string | null;
  caption?: string | null;
  sort_order?: number;
}

export interface ShopGalleryImageRecord {
  id: string;
  shop_id: string;
  media_asset_id?: string | null;
  image_url: string;
  public_id?: string | null;
  alt_text?: string | null;
  caption?: string | null;
  sort_order: number;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  bytes?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface UpsertShopGalleryImageRow {
  media_asset_id?: string | null;
  image_url: string;
  public_id?: string | null;
  alt_text?: string | null;
  caption?: string | null;
  sort_order: number;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  bytes?: number | null;
}

export interface CreateShopInput {
  name: string;
  legal_name?: string;
  gstin?: string | null;
  gst_registration_type?: 'regular' | 'composition' | 'unregistered';
  pan?: string | null;
  state?: string | null;
  state_code?: string | null;
  registered_address?: string | null;
  pincode?: string | null;
  signature_url?: string | null;
  location?: string;
  category?: string;
  category_id?: string | null;
  logo_url?: string | null;
  logo_public_id?: string | null;
  logo_alt_text?: string | null;
  banner_url?: string;
  banner_public_id?: string | null;
  banner_alt_text?: string | null;
  gallery_images?: ShopGalleryImageInput[];
  owner_id: string;
  is_active?: boolean;
  verification_status?: ShopVerificationStatus;
  kyc_documents?: ShopKycDocument[];
}

export interface UpdateShopInput {
  name?: string;
  legal_name?: string | null;
  gstin?: string | null;
  gst_registration_type?: 'regular' | 'composition' | 'unregistered';
  pan?: string | null;
  state?: string | null;
  state_code?: string | null;
  registered_address?: string | null;
  pincode?: string | null;
  signature_url?: string | null;
  location?: string;
  category?: string;
  category_id?: string | null;
  logo_url?: string | null;
  logo_public_id?: string | null;
  logo_alt_text?: string | null;
  banner_url?: string;
  banner_public_id?: string | null;
  banner_alt_text?: string | null;
  gallery_images?: ShopGalleryImageInput[];
  owner_id?: string;
  is_active?: boolean;
  verification_status?: ShopVerificationStatus;
  verification_notes?: string | null;
  rejection_reason?: string | null;
  kyc_documents?: ShopKycDocument[];
}

export interface ShopVerificationLog {
  id: string;
  shop_id: string;
  previous_status: string | null;
  new_status: string;
  actor_id: string | null;
  notes: string | null;
  reason: string | null;
  kyc_snapshot: Record<string, unknown>;
  created_at: string;
}

export interface ShopRepository {
  create(data: CreateShopInput): Promise<any>;
  findAll(): Promise<any[]>;
  findById(id: string): Promise<any | null>;
  findByOwnerId(ownerId: string): Promise<any[]>;
  update(id: string, data: UpdateShopInput): Promise<any>;
  delete(id: string): Promise<void>;
  count(): Promise<number>;
  findVerificationQueue?(params: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: any[]; total: number; page: number; limit: number; totalPages: number }>;
  verifyShop?(params: {
    shopId: string;
    actorId: string;
    decision: ShopVerificationStatus;
    notes?: string | null;
    reason?: string | null;
    setActive?: boolean;
  }): Promise<any>;
  submitKycDocuments?(params: {
    shopId: string;
    ownerId: string;
    isAdmin?: boolean;
    kycDocuments: ShopKycDocument[];
    notes?: string | null;
  }): Promise<any>;
  findVerificationLogs?(shopId: string): Promise<ShopVerificationLog[]>;
  listShopGallery?(shopId: string): Promise<ShopGalleryImageRecord[]>;
  replaceShopGallery?(shopId: string, images: UpsertShopGalleryImageRow[]): Promise<ShopGalleryImageRecord[]>;
  addShopGalleryImage?(shopId: string, image: UpsertShopGalleryImageRow): Promise<ShopGalleryImageRecord>;
  reorderShopGallery?(shopId: string, orderedImageIds: string[]): Promise<ShopGalleryImageRecord[]>;
  updateShopGalleryImage?(
    shopId: string,
    imageId: string,
    patch: { alt_text?: string | null; caption?: string | null; sort_order?: number },
  ): Promise<ShopGalleryImageRecord>;
  deleteShopGalleryImage?(shopId: string, imageId: string): Promise<ShopGalleryImageRecord | null>;
}
