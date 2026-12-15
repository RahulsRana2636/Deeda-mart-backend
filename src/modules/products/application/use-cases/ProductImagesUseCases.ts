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
import { MAX_PRODUCT_IMAGES } from '../../domain/entities/Product.js';
import type {
  ProductImageInput,
  ProductImageRecord,
  ProductRepository,
  UpsertProductImageRow,
} from '../ports/ProductRepository.js';

export interface ResolveProductImagesParams {
  images: ProductImageInput[];
  productName?: string;
  productId?: string;
  ownerId?: string | null;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
}

export async function resolveProductImagesPayload({
  images,
  productName,
  productId,
  ownerId,
  mediaStorage,
  mediaUseCases,
}: ResolveProductImagesParams): Promise<{
  rows: UpsertProductImageRow[];
  primaryImageUrl: string;
}> {
  if (!Array.isArray(images)) {
    throw new ValidationError('Product images must be an array.');
  }
  if (images.length > MAX_PRODUCT_IMAGES) {
    throw new ValidationError(`A product can have at most ${MAX_PRODUCT_IMAGES} images.`);
  }

  const nonEmpty = images.filter(
    (item) =>
      item &&
      ((typeof item.imageDataUri === 'string' && item.imageDataUri.trim() !== '') ||
        (typeof item.image_url === 'string' && item.image_url.trim() !== '')),
  );

  if (nonEmpty.length === 0) {
    return { rows: [], primaryImageUrl: '' };
  }

  let primaryAssigned = false;
  const rows: UpsertProductImageRow[] = [];

  for (let idx = 0; idx < nonEmpty.length; idx++) {
    const item = nonEmpty[idx];
    const rawSource =
      item.imageDataUri && item.imageDataUri.trim() !== ''
        ? item.imageDataUri.trim()
        : (item.image_url || '').trim();

    const resolved = await resolveEntityImageAsset({
      value: rawSource,
      folder: 'products',
      publicIdPrefix: productId ? `prod_${productId.slice(0, 8)}_${idx}` : `prod_${idx}`,
      mediaStorage,
    });

    if (!resolved.url) continue;

    const altText = sanitizeAltText(item.alt_text) ?? (productName ? productName.trim() : null);
    const wantsPrimary = Boolean(item.is_primary) && !primaryAssigned;
    if (wantsPrimary) primaryAssigned = true;

    let mediaAssetId: string | null = null;
    if (mediaUseCases && (resolved.uploaded || resolved.url)) {
      const asset = await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolved.url,
        publicId: resolved.uploaded?.publicId ?? resolved.publicId ?? null,
        assetId: resolved.uploaded?.assetId ?? null,
        provider: resolved.uploaded?.provider,
        folder: 'products',
        format: resolved.uploaded?.format ?? null,
        width: resolved.uploaded?.width ?? null,
        height: resolved.uploaded?.height ?? null,
        bytes: resolved.uploaded?.bytes ?? null,
        altText,
        entityType: 'product',
        entityId: productId ?? null,
        slot: wantsPrimary ? 'primary' : 'gallery',
        uploadedBy: ownerId ?? null,
      });
      mediaAssetId = asset?.id ?? null;
    }

    rows.push({
      media_asset_id: mediaAssetId,
      image_url: resolved.url,
      public_id: resolved.uploaded?.publicId ?? resolved.publicId ?? null,
      alt_text: altText,
      is_primary: wantsPrimary,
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

  if (rows.length > 0 && !primaryAssigned) {
    rows[0].is_primary = true;
  }

  rows.sort((a, b) => a.sort_order - b.sort_order);
  const primaryRow = rows.find((r) => r.is_primary) || rows[0];

  return {
    rows,
    primaryImageUrl: primaryRow ? primaryRow.image_url : '',
  };
}

export interface ProductImagesUseCasesDependencies {
  productRepository: ProductRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  cloudinaryCloudName?: string;
}

export interface ProductImagesUseCases {
  listImages(productId: string): Promise<ProductImageRecord[]>;
  addImages(
    productId: string,
    images: ProductImageInput[],
    actor?: { id?: string; role?: string },
  ): Promise<ProductImageRecord[]>;
  reorderImages(
    productId: string,
    orderedImageIds: string[],
    actor?: { id?: string; role?: string },
  ): Promise<ProductImageRecord[]>;
  updateImage(
    productId: string,
    imageId: string,
    patch: { is_primary?: boolean; alt_text?: string | null },
    actor?: { id?: string; role?: string },
  ): Promise<ProductImageRecord>;
  deleteImage(
    productId: string,
    imageId: string,
    actor?: { id?: string; role?: string },
  ): Promise<{ deleted: boolean; images: ProductImageRecord[] }>;
}

const assertCanManageProduct = async (
  productRepository: ProductRepository,
  productId: string,
  actor?: { id?: string; role?: string },
) => {
  const product = await productRepository.findById(productId);
  if (!product) {
    throw new NotFoundError('Product not found.');
  }
  if (actor && actor.role !== 'admin' && product.owner_id && product.owner_id !== actor.id) {
    throw new ForbiddenError('Unauthorized: You do not own this product.');
  }
  return product;
};

export const createProductImagesUseCases = ({
  productRepository,
  mediaStorage,
  mediaUseCases,
  cloudinaryCloudName,
}: ProductImagesUseCasesDependencies): ProductImagesUseCases => ({
  async listImages(productId) {
    const product = await productRepository.findById(productId);
    if (!product) throw new NotFoundError('Product not found.');
    if (productRepository.listProductImages) {
      return productRepository.listProductImages(productId);
    }
    return Array.isArray(product.images) ? product.images : [];
  },

  async addImages(productId, images, actor) {
    const product = await assertCanManageProduct(productRepository, productId, actor);
    if (!productRepository.listProductImages || !productRepository.addProductImage) {
      throw new ValidationError('Product image gallery repository methods are unavailable.');
    }
    const existing = await productRepository.listProductImages(productId);
    if (existing.length + images.length > MAX_PRODUCT_IMAGES) {
      throw new ValidationError(`A product can have at most ${MAX_PRODUCT_IMAGES} images.`);
    }

    const { rows } = await resolveProductImagesPayload({
      images,
      productName: product.name,
      productId,
      ownerId: actor?.id || product.owner_id,
      mediaStorage,
      mediaUseCases,
    });

    let nextOrder = existing.reduce((max, item) => Math.max(max, Number(item.sort_order || 0)), -1) + 1;
    const hasExistingPrimary = existing.some((item) => item.is_primary);

    for (const row of rows) {
      await productRepository.addProductImage(productId, {
        ...row,
        is_primary: hasExistingPrimary ? Boolean(row.is_primary) : row.is_primary,
        sort_order: nextOrder++,
      });
    }

    return productRepository.listProductImages(productId);
  },

  async reorderImages(productId, orderedImageIds, actor) {
    await assertCanManageProduct(productRepository, productId, actor);
    if (!Array.isArray(orderedImageIds) || orderedImageIds.length === 0) {
      throw new ValidationError('orderedImageIds must be a non-empty array.');
    }
    if (!productRepository.reorderProductImages) {
      throw new ValidationError('Product image reordering is unavailable.');
    }
    return productRepository.reorderProductImages(productId, orderedImageIds);
  },

  async updateImage(productId, imageId, patch, actor) {
    await assertCanManageProduct(productRepository, productId, actor);
    if (!productRepository.updateProductImage) {
      throw new ValidationError('Product image update is unavailable.');
    }
    return productRepository.updateProductImage(productId, imageId, {
      ...(patch.is_primary !== undefined ? { is_primary: Boolean(patch.is_primary) } : {}),
      ...(patch.alt_text !== undefined ? { alt_text: sanitizeAltText(patch.alt_text) } : {}),
    });
  },

  async deleteImage(productId, imageId, actor) {
    await assertCanManageProduct(productRepository, productId, actor);
    if (!productRepository.deleteProductImage || !productRepository.listProductImages) {
      throw new ValidationError('Product image deletion is unavailable.');
    }
    const removed = await productRepository.deleteProductImage(productId, imageId);
    if (!removed) {
      throw new NotFoundError('Product image not found.');
    }
    if (removed.image_url) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: removed.image_url,
        nextUrl: '',
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }
    const remaining = await productRepository.listProductImages(productId);
    return { deleted: true, images: remaining };
  },
});
