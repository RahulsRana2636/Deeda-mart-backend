import { ProductRepository, UpdateProductInput } from '../ports/ProductRepository.js';
import { ShopRepository } from '../../../shops/application/ports/ShopRepository.js';
import type { InventoryRepository } from '../../../inventory/application/ports/InventoryRepository.js';
import { validateProductInput } from '../../domain/entities/Product.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import {
  resolveEntityImageAsset,
  cleanupReplacedCloudinaryImage,
} from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { resolveProductImagesPayload } from './ProductImagesUseCases.js';
import {
  NotFoundError,
  ForbiddenError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface UpdateProductDependencies {
  productRepository: ProductRepository;
  shopRepository: ShopRepository;
  inventoryRepository?: InventoryRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  cloudinaryCloudName?: string;
  eventBus?: IEventBus;
  lowStockThreshold?: number;
  onOutboxWakeup?: () => void;
}

export interface UserContext {
  id?: string;
  role?: string;
}

export const createUpdateProduct =
  ({
    productRepository,
    shopRepository,
    inventoryRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName,
    eventBus,
    lowStockThreshold = 5,
    onOutboxWakeup,
  }: UpdateProductDependencies) =>
  async (id: string, input: UpdateProductInput, user?: UserContext): Promise<any> => {
    if (!id) {
      throw new ValidationError('Product ID is required');
    }

    const existingProduct = await productRepository.findById(id);
    if (!existingProduct) {
      throw new NotFoundError('Product not found');
    }

    // Authorization: if caller is not an admin, verify ownership
    if (user && user.role !== 'admin' && existingProduct.owner_id && existingProduct.owner_id !== user.id) {
      throw new ForbiddenError('Unauthorized: You do not own this product');
    }

    // Prevent changing product ownership via update
    if ((input as any).owner_id !== undefined && (input as any).owner_id !== existingProduct.owner_id) {
      throw new ForbiddenError('Product owner cannot be modified');
    }

    // If updating shop_id, validate target shop existence, ownership, and active state
    if (input.shop_id !== undefined && input.shop_id !== null && input.shop_id !== existingProduct.shop_id) {
      const targetShop = await shopRepository.findById(input.shop_id);
      if (!targetShop) {
        throw new NotFoundError('Shop not found');
      }

      const ownerToCheck = existingProduct.owner_id || user?.id;
      if (ownerToCheck && targetShop.owner_id !== ownerToCheck) {
        throw new ForbiddenError('Shop does not belong to the product owner');
      }

      if (targetShop.is_active === false) {
        throw new ValidationError('Cannot assign product to an inactive shop');
      }
    }

    // Merge existing values with update input to ensure full pricing and stock validation
    const mergedPrice = input.price !== undefined ? input.price : Number(existingProduct.price);
    const mergedDiscount =
      input.discount_price !== undefined
        ? input.discount_price
        : (existingProduct.discount_price != null ? Number(existingProduct.discount_price) : undefined);
    const mergedQuantity = input.quantity !== undefined ? input.quantity : Number(existingProduct.quantity);
    const mergedAvailability = input.availability !== undefined ? input.availability : existingProduct.availability;

    validateProductInput({
      name: input.name ?? existingProduct.name,
      price: mergedPrice,
      discount_price: mergedDiscount,
      quantity: mergedQuantity,
      availability: mergedAvailability,
      low_stock_threshold: input.low_stock_threshold,
      hsn_code: input.hsn_code,
      gst_rate: input.gst_rate,
      tax_category: input.tax_category,
    });

    const existingImages = Array.isArray(existingProduct.images)
      ? existingProduct.images
      : productRepository.listProductImages
        ? await productRepository.listProductImages(id)
        : [];

    let resolvedImageUrl: string | null | undefined;
    let resolvedImagesRows: Awaited<ReturnType<typeof resolveProductImagesPayload>>['rows'] | undefined;

    if (Array.isArray(input.images)) {
      const resolvedGallery = await resolveProductImagesPayload({
        images: input.images,
        productName: input.name ?? existingProduct.name,
        productId: id,
        ownerId: user?.id || existingProduct.owner_id,
        mediaStorage,
        mediaUseCases,
      });
      resolvedImagesRows = resolvedGallery.rows;
      resolvedImageUrl = resolvedGallery.primaryImageUrl;
    } else {
      const rawIncomingImage =
        input.image_url !== undefined ? input.image_url : (input as any).image;
      if (rawIncomingImage !== undefined) {
        const resolvedSingle = await resolveEntityImageAsset({
          value: rawIncomingImage,
          folder: 'products',
          publicIdPrefix: `prod_${id.slice(0, 8)}`,
          mediaStorage,
        });
        resolvedImageUrl = resolvedSingle.url ?? '';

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
              altText: (input.name ?? existingProduct.name)?.trim() || null,
              entityType: 'product',
              entityId: id,
              slot: 'primary',
              uploadedBy: user?.id || existingProduct.owner_id || null,
            });
            mediaAssetId = asset?.id ?? null;
          }
          resolvedImagesRows = [
            {
              media_asset_id: mediaAssetId,
              image_url: resolvedSingle.url,
              public_id: resolvedSingle.uploaded?.publicId ?? resolvedSingle.publicId ?? null,
              alt_text: (input.name ?? existingProduct.name)?.trim() || null,
              is_primary: true,
              sort_order: 0,
              width: resolvedSingle.uploaded?.width ?? null,
              height: resolvedSingle.uploaded?.height ?? null,
              format: resolvedSingle.uploaded?.format ?? null,
              bytes: resolvedSingle.uploaded?.bytes ?? null,
            },
          ];
        } else {
          resolvedImagesRows = [];
        }
      }
    }

    const normalizedInput: UpdateProductInput = {
      ...input,
      ...(resolvedImageUrl !== undefined ? { image_url: resolvedImageUrl ?? '' } : {}),
    };
    delete normalizedInput.images;

    const hasStockMutation =
      inventoryRepository &&
      normalizedInput.quantity !== undefined &&
      Number(normalizedInput.quantity) !== Number(existingProduct.quantity ?? 0);

    let updated: any;
    if (hasStockMutation) {
      const nonStockInput: UpdateProductInput = { ...normalizedInput };
      delete nonStockInput.quantity;
      delete nonStockInput.availability;

      if (Object.keys(nonStockInput).length > 0) {
        await productRepository.update(id, nonStockInput);
      }

      const adjResult = await inventoryRepository.adjustStockAtomically({
        productId: id,
        mode: 'set',
        value: Number(normalizedInput.quantity),
        reason: 'manual_edit',
        notes: 'Updated via product editor',
        lowStockThreshold: normalizedInput.low_stock_threshold,
        actorId: user?.id || existingProduct.owner_id,
        actorRole: user?.role || 'shopkeeper',
        movementType: 'manual_adjustment',
        referenceType: 'product',
        referenceId: id,
      });

      updated = await productRepository.findById(id);
      if (updated) {
        updated.quantity = adjResult.quantity;
        updated.reserved_quantity = adjResult.reservedQuantity;
        updated.available_quantity = adjResult.availableQuantity;
        updated.availability = adjResult.availability;
      }
    } else {
      updated = await productRepository.update(id, normalizedInput);
    }

    if (resolvedImagesRows !== undefined && productRepository.replaceProductImages) {
      const savedImages = await productRepository.replaceProductImages(id, resolvedImagesRows);
      const updatedTarget = Array.isArray(updated) ? updated[0] : updated;
      if (updatedTarget) {
        updatedTarget.images = savedImages;
      }
      const nextUrls = new Set(savedImages.map((img) => img.image_url));
      const previousUrls = new Set<string>(
        [
          existingProduct.image_url,
          ...existingImages.map((img: any) => img?.image_url),
        ].filter((u): u is string => Boolean(u)),
      );
      for (const prevUrl of previousUrls) {
        if (!nextUrls.has(prevUrl)) {
          await cleanupReplacedCloudinaryImage({
            previousUrl: prevUrl,
            nextUrl: '',
            cloudName: cloudinaryCloudName,
            mediaStorage,
          });
        }
      }
    } else if (resolvedImageUrl !== undefined) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: existingProduct.image_url,
        nextUrl: resolvedImageUrl,
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }

    const updatedRow = Array.isArray(updated) ? updated[0] : updated;
    const effectiveThreshold = Number(
      updatedRow?.low_stock_threshold ??
        input.low_stock_threshold ??
        existingProduct.low_stock_threshold ??
        lowStockThreshold,
    );
    const updatedQty =
      updatedRow?.available_quantity ?? updatedRow?.quantity ?? mergedQuantity;
    if (
      updatedQty !== undefined &&
      updatedQty !== null &&
      Number(updatedQty) <= effectiveThreshold &&
      existingProduct.owner_id
    ) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.LOW_STOCK, {
          productId: id,
          productName: updatedRow?.name || input.name || existingProduct.name,
          quantity: Number(updatedQty),
          threshold: effectiveThreshold,
          ownerId: existingProduct.owner_id,
          shopId: updatedRow?.shop_id ?? existingProduct.shop_id ?? null,
        }),
      );
    }

    if (onOutboxWakeup) {
      onOutboxWakeup();
    }

    return updated;
  };
