import { ProductRepository, CreateProductInput } from '../ports/ProductRepository.js';
import { ShopRepository } from '../../../shops/application/ports/ShopRepository.js';
import type { InventoryRepository } from '../../../inventory/application/ports/InventoryRepository.js';
import { validateProductInput } from '../../domain/entities/Product.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { resolveEntityImageAsset } from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { resolveProductImagesPayload } from './ProductImagesUseCases.js';
import {
  NotFoundError,
  ForbiddenError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface CreateProductDependencies {
  productRepository: ProductRepository;
  shopRepository: ShopRepository;
  inventoryRepository?: InventoryRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
}

export const createCreateProduct =
  ({
    productRepository,
    shopRepository,
    inventoryRepository,
    mediaStorage,
    mediaUseCases,
  }: CreateProductDependencies) =>
  async (input: CreateProductInput): Promise<any> => {
    validateProductInput(input);

    if (input.shop_id) {
      const shop = await shopRepository.findById(input.shop_id);
      if (!shop) {
        throw new NotFoundError('Shop not found');
      }

      if (input.owner_id && shop.owner_id !== input.owner_id) {
        throw new ForbiddenError('Shop does not belong to the product owner');
      }

      if (shop.is_active === false) {
        throw new ValidationError('Cannot assign product to an inactive shop');
      }
    }

    let resolvedPrimaryUrl: string | undefined;
    let resolvedImagesRows: Awaited<ReturnType<typeof resolveProductImagesPayload>>['rows'] | undefined;

    if (Array.isArray(input.images)) {
      const resolvedGallery = await resolveProductImagesPayload({
        images: input.images,
        productName: input.name,
        ownerId: input.owner_id,
        mediaStorage,
        mediaUseCases,
      });
      resolvedImagesRows = resolvedGallery.rows;
      resolvedPrimaryUrl = resolvedGallery.primaryImageUrl;
    } else {
      const rawImage = input.image_url !== undefined ? input.image_url : (input as any).image;
      const resolvedSingle = await resolveEntityImageAsset({
        value: rawImage,
        folder: 'products',
        publicIdPrefix: 'prod',
        mediaStorage,
      });
      resolvedPrimaryUrl = resolvedSingle.url ?? undefined;

      if (resolvedSingle.url) {
        let mediaAssetId: string | null = null;
        if (mediaUseCases) {
          const asset = await mediaUseCases.recordEntityMediaMetadata({
            secureUrl: resolvedSingle.url,
            publicId: resolvedSingle.uploaded?.publicId ?? resolvedSingle.publicId ?? null,
            assetId: resolvedSingle.uploaded?.assetId ?? null,
            provider: resolvedSingle.uploaded?.provider,
            folder: 'products',
            format: resolvedSingle.uploaded?.format ?? null,
            width: resolvedSingle.uploaded?.width ?? null,
            height: resolvedSingle.uploaded?.height ?? null,
            bytes: resolvedSingle.uploaded?.bytes ?? null,
            altText: input.name?.trim() || null,
            entityType: 'product',
            slot: 'primary',
            uploadedBy: input.owner_id ?? null,
          });
          mediaAssetId = asset?.id ?? null;
        }
        resolvedImagesRows = [
          {
            media_asset_id: mediaAssetId,
            image_url: resolvedSingle.url,
            public_id: resolvedSingle.uploaded?.publicId ?? resolvedSingle.publicId ?? null,
            alt_text: input.name?.trim() || null,
            is_primary: true,
            sort_order: 0,
            width: resolvedSingle.uploaded?.width ?? null,
            height: resolvedSingle.uploaded?.height ?? null,
            format: resolvedSingle.uploaded?.format ?? null,
            bytes: resolvedSingle.uploaded?.bytes ?? null,
          },
        ];
      }
    }

    const normalizedInput: CreateProductInput = {
      ...input,
      ...(resolvedPrimaryUrl !== undefined ? { image_url: resolvedPrimaryUrl || undefined } : {}),
    };
    delete normalizedInput.images;

    const created = await productRepository.create(normalizedInput);
    const createdRow = Array.isArray(created) ? created[0] : created;

    if (createdRow?.id && resolvedImagesRows && resolvedImagesRows.length > 0 && productRepository.replaceProductImages) {
      const savedImages = await productRepository.replaceProductImages(createdRow.id, resolvedImagesRows);
      createdRow.images = savedImages;
    }

    if (inventoryRepository && createdRow?.id) {
      await inventoryRepository
        .recordInitialStockMovement({
          productId: createdRow.id,
          shopId: createdRow.shop_id ?? input.shop_id ?? null,
          quantity: Number(createdRow.quantity ?? input.quantity ?? 0),
          actorId: createdRow.owner_id ?? input.owner_id ?? null,
        })
        .catch(() => {});
    }

    return created;
  };
