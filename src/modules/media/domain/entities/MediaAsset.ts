import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type MediaEntityType =
  | 'product'
  | 'shop'
  | 'user'
  | 'review'
  | 'return'
  | 'category'
  | 'brand'
  | 'cms_banner'
  | 'cms_page'
  | 'promotion'
  | 'wholesaler'
  | 'support_ticket'
  | 'unassigned';

export type MediaProvider = 'cloudinary' | 'external' | 'mock_fallback';

export interface MediaAsset {
  id: string;
  publicId: string | null;
  secureUrl: string;
  assetId: string | null;
  provider: MediaProvider;
  folder: string;
  resourceType: string;
  format: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  altText: string | null;
  entityType: MediaEntityType;
  entityId: string | null;
  slot: string | null;
  uploadedBy: string | null;
  isActive: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export const ALLOWED_MEDIA_FOLDERS = new Set([
  'products',
  'shops',
  'shops/logos',
  'shops/banners',
  'shops/gallery',
  'avatars',
  'reviews',
  'returns',
  'support',
  'categories',
  'brands',
  'promotions',
  'cms',
  'cms/banners',
  'cms/pages',
  'cms/categories',
  'cms/shops',
  'wholesalers',
  'general',
]);

export const ALLOWED_ENTITY_TYPES = new Set<MediaEntityType>([
  'product',
  'shop',
  'user',
  'review',
  'return',
  'category',
  'brand',
  'cms_banner',
  'cms_page',
  'promotion',
  'wholesaler',
  'support_ticket',
  'unassigned',
]);

export function normalizeMediaFolder(folder?: string | null): string {
  const clean = (folder || 'general')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '');
  if (!clean) return 'general';
  if (!ALLOWED_MEDIA_FOLDERS.has(clean)) {
    throw new ValidationError(
      `Unsupported media folder "${clean}". Allowed folders: ${Array.from(ALLOWED_MEDIA_FOLDERS).join(', ')}`,
    );
  }
  return clean;
}

export function normalizeEntityType(entityType?: string | null): MediaEntityType {
  const clean = (entityType || 'unassigned').trim().toLowerCase() as MediaEntityType;
  if (!ALLOWED_ENTITY_TYPES.has(clean)) {
    throw new ValidationError(`Unsupported media entityType "${entityType}".`);
  }
  return clean;
}

export function sanitizeAltText(altText?: string | null): string | null {
  if (altText === undefined || altText === null) return null;
  const trimmed = altText.trim();
  if (!trimmed) return null;
  if (trimmed.length > 240) {
    throw new ValidationError('Alt text cannot exceed 240 characters.');
  }
  return trimmed;
}
