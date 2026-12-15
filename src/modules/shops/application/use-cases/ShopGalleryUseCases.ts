import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import {
  cleanupReplacedCloudinaryImage,
  resolveEntityImageAsset,
} from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { sanitizeAltText } from '../../../media/domain/entities/MediaAsset.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import { MAX_SHOP_GALLERY_IMAGES } from '../../domain/entities/Shop.js';
import type {
  ShopGalleryImageInput,
  ShopGalleryImageRecord,
  ShopRepository,
  UpsertShopGalleryImageRow,
} from '../ports/ShopRepository.js';

export async function resolveShopGalleryPayload({
  images,
  shopName,
  shopId,
  ownerId,
  mediaStorage,
  mediaUseCases,
}: {
  images: ShopGalleryImageInput[];
  shopName?: string;
  shopId?: string;
  ownerId?: string | null;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
}): Promise<UpsertShopGalleryImageRow[]> {
  if (!Array.isArray(images)) {
    throw new ValidationError('Shop gallery images must be an array.');
  }
  if (images.length > MAX_SHOP_GALLERY_IMAGES) {
    throw new ValidationError(`A shop gallery can contain at most ${MAX_SHOP_GALLERY_IMAGES} images.`);
  }

  const nonEmpty = images.filter(
    (item) =>
      item &&
      ((typeof item.imageDataUri === 'string' && item.imageDataUri.trim() !== '') ||
        (typeof item.image_url === 'string' && item.image_url.trim() !== '')),
  );

  const rows: UpsertShopGalleryImageRow[] = [];

  for (let idx = 0; idx < nonEmpty.length; idx++) {
    const item = nonEmpty[idx];
    const rawSource =
      item.imageDataUri && item.imageDataUri.trim() !== ''
        ? item.imageDataUri.trim()
        : (item.image_url || '').trim();

    const resolved = await resolveEntityImageAsset({
      value: rawSource,
      folder: 'shops/gallery',
      publicIdPrefix: shopId ? `shop_gal_${shopId.slice(0, 8)}_${idx}` : `shop_gal_${idx}`,
      mediaStorage,
    });

    if (!resolved.url) continue;

    const altText =
      sanitizeAltText(item.alt_text) ??
      (shopName ? `${shopName.trim()} gallery photo ${idx + 1}` : null);
    const caption = item.caption ? item.caption.trim().slice(0, 240) : null;

    let mediaAssetId: string | null = null;
    if (mediaUseCases) {
      const asset = await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolved.url,
        publicId: resolved.uploaded?.publicId ?? resolved.publicId ?? null,
        assetId: resolved.uploaded?.assetId ?? null,
        provider: resolved.uploaded?.provider,
        folder: 'shops/gallery',
        format: resolved.uploaded?.format ?? null,
        width: resolved.uploaded?.width ?? null,
        height: resolved.uploaded?.height ?? null,
        bytes: resolved.uploaded?.bytes ?? null,
        altText,
        entityType: 'shop',
        entityId: shopId ?? null,
        slot: 'gallery',
        uploadedBy: ownerId ?? null,
      });
      mediaAssetId = asset?.id ?? null;
    }

    rows.push({
      media_asset_id: mediaAssetId,
      image_url: resolved.url,
      public_id: resolved.uploaded?.publicId ?? resolved.publicId ?? null,
      alt_text: altText,
      caption,
      sort_order:
        item.sort_order !== undefined && Number.isInteger(Number(item.sort_order)) && Number(item.sort_order) >= 0
          ? Number(item.sort_order)
          : idx,
      width: resolved.uploaded?.width ?? null,
      height: resolved.uploaded?.height ?? null,
      format: resolved.uploaded?.format ?? null,
      bytes: resolved.uploaded?.bytes ?? null,
    });
  }

  return rows.sort((a, b) => a.sort_order - b.sort_order);
}

export interface ShopGalleryUseCasesDependencies {
  shopRepository: ShopRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  cloudinaryCloudName?: string;
}

export interface ShopGalleryUseCases {
  listGallery(shopId: string): Promise<ShopGalleryImageRecord[]>;
  addImages(
    shopId: string,
    images: ShopGalleryImageInput[],
    actor?: { id?: string; role?: string },
  ): Promise<ShopGalleryImageRecord[]>;
  reorderGallery(
    shopId: string,
    orderedImageIds: string[],
    actor?: { id?: string; role?: string },
  ): Promise<ShopGalleryImageRecord[]>;
  updateImage(
    shopId: string,
    imageId: string,
    patch: { alt_text?: string | null; caption?: string | null },
    actor?: { id?: string; role?: string },
  ): Promise<ShopGalleryImageRecord>;
  deleteImage(
    shopId: string,
    imageId: string,
    actor?: { id?: string; role?: string },
  ): Promise<{ deleted: boolean; gallery: ShopGalleryImageRecord[] }>;
}

const assertCanManageShop = async (
  shopRepository: ShopRepository,
  shopId: string,
  actor?: { id?: string; role?: string },
) => {
  const shop = await shopRepository.findById(shopId);
  if (!shop) {
    throw new NotFoundError('Shop not found.');
  }
  if (actor && actor.role !== 'admin' && shop.owner_id && shop.owner_id !== actor.id) {
    throw new ForbiddenError('Unauthorized: You do not own this shop.');
  }
  return shop;
};

export const createShopGalleryUseCases = ({
  shopRepository,
  mediaStorage,
  mediaUseCases,
  cloudinaryCloudName,
}: ShopGalleryUseCasesDependencies): ShopGalleryUseCases => ({
  async listGallery(shopId) {
    const shop = await shopRepository.findById(shopId);
    if (!shop) throw new NotFoundError('Shop not found.');
    if (shopRepository.listShopGallery) {
      return shopRepository.listShopGallery(shopId);
    }
    return Array.isArray(shop.gallery_images) ? shop.gallery_images : [];
  },

  async addImages(shopId, images, actor) {
    const shop = await assertCanManageShop(shopRepository, shopId, actor);
    if (!shopRepository.listShopGallery || !shopRepository.addShopGalleryImage) {
      throw new ValidationError('Shop gallery repository methods are unavailable.');
    }
    const existing = await shopRepository.listShopGallery(shopId);
    if (existing.length + images.length > MAX_SHOP_GALLERY_IMAGES) {
      throw new ValidationError(`A shop gallery can contain at most ${MAX_SHOP_GALLERY_IMAGES} images.`);
    }

    const rows = await resolveShopGalleryPayload({
      images,
      shopName: shop.name,
      shopId,
      ownerId: actor?.id || shop.owner_id,
      mediaStorage,
      mediaUseCases,
    });

    let nextOrder = existing.reduce((max, item) => Math.max(max, Number(item.sort_order || 0)), -1) + 1;
    for (const row of rows) {
      await shopRepository.addShopGalleryImage(shopId, {
        ...row,
        sort_order: nextOrder++,
      });
    }

    return shopRepository.listShopGallery(shopId);
  },

  async reorderGallery(shopId, orderedImageIds, actor) {
    await assertCanManageShop(shopRepository, shopId, actor);
    if (!Array.isArray(orderedImageIds) || orderedImageIds.length === 0) {
      throw new ValidationError('orderedImageIds must be a non-empty array.');
    }
    if (!shopRepository.reorderShopGallery) {
      throw new ValidationError('Shop gallery reordering is unavailable.');
    }
    return shopRepository.reorderShopGallery(shopId, orderedImageIds);
  },

  async updateImage(shopId, imageId, patch, actor) {
    await assertCanManageShop(shopRepository, shopId, actor);
    if (!shopRepository.updateShopGalleryImage) {
      throw new ValidationError('Shop gallery update is unavailable.');
    }
    return shopRepository.updateShopGalleryImage(shopId, imageId, {
      ...(patch.alt_text !== undefined ? { alt_text: sanitizeAltText(patch.alt_text) } : {}),
      ...(patch.caption !== undefined
        ? { caption: patch.caption ? patch.caption.trim().slice(0, 240) : null }
        : {}),
    });
  },

  async deleteImage(shopId, imageId, actor) {
    await assertCanManageShop(shopRepository, shopId, actor);
    if (!shopRepository.deleteShopGalleryImage || !shopRepository.listShopGallery) {
      throw new ValidationError('Shop gallery deletion is unavailable.');
    }
    const removed = await shopRepository.deleteShopGalleryImage(shopId, imageId);
    if (!removed) {
      throw new NotFoundError('Shop gallery image not found.');
    }
    if (removed.image_url) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: removed.image_url,
        nextUrl: '',
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }
    const gallery = await shopRepository.listShopGallery(shopId);
    return { deleted: true, gallery };
  },
});
