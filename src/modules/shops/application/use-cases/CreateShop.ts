import { ShopRepository, CreateShopInput } from '../ports/ShopRepository.js';
import { validateShopInput } from '../../domain/entities/Shop.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { resolveEntityImageAsset } from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { sanitizeAltText } from '../../../media/domain/entities/MediaAsset.js';
import { resolveShopGalleryPayload } from './ShopGalleryUseCases.js';
import { ValidationError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface CreateShopDependencies {
  shopRepository: ShopRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  eventBus?: IEventBus;
}

export const createCreateShop =
  ({ shopRepository, mediaStorage, mediaUseCases, eventBus }: CreateShopDependencies) =>
  async (input: CreateShopInput): Promise<any> => {
    if (!input.name || input.name.trim() === '') {
      throw new ValidationError('Name is required');
    }
    if (!input.owner_id) {
      throw new UnauthorizedError('Unauthorized: user not found');
    }

    const { normalizedGstin, normalizedPan, resolvedStateCode } = validateShopInput({
      name: input.name,
      gstin: input.gstin,
      gst_registration_type: input.gst_registration_type,
      pan: input.pan,
      state: input.state || input.location,
      state_code: input.state_code,
    });

    const resolvedBanner = await resolveEntityImageAsset({
      value: input.banner_url,
      folder: 'shops',
      publicIdPrefix: 'shop_banner',
      mediaStorage,
    });

    const resolvedLogo =
      input.logo_url !== undefined
        ? await resolveEntityImageAsset({
            value: input.logo_url,
            folder: 'shops/logos',
            publicIdPrefix: 'shop_logo',
            mediaStorage,
          })
        : { url: undefined };

    const galleryRows = Array.isArray(input.gallery_images)
      ? await resolveShopGalleryPayload({
          images: input.gallery_images,
          shopName: input.name,
          ownerId: input.owner_id,
          mediaStorage,
          mediaUseCases,
        })
      : undefined;

    const createPayload: CreateShopInput = {
      ...input,
      ...(normalizedGstin !== undefined ? { gstin: normalizedGstin } : {}),
      ...(normalizedPan !== undefined ? { pan: normalizedPan } : {}),
      ...(resolvedStateCode ? { state_code: resolvedStateCode } : {}),
      ...(resolvedBanner.url !== undefined ? { banner_url: resolvedBanner.url || undefined } : {}),
      ...(resolvedBanner.publicId ? { banner_public_id: resolvedBanner.publicId } : {}),
      ...(input.banner_alt_text !== undefined
        ? { banner_alt_text: sanitizeAltText(input.banner_alt_text) }
        : {}),
      ...(resolvedLogo.url !== undefined ? { logo_url: resolvedLogo.url || null } : {}),
      ...(resolvedLogo.publicId ? { logo_public_id: resolvedLogo.publicId } : {}),
      ...(input.logo_alt_text !== undefined
        ? { logo_alt_text: sanitizeAltText(input.logo_alt_text) }
        : {}),
    };
    delete createPayload.gallery_images;

    const createdShop = await shopRepository.create(createPayload);

    if (createdShop?.id && mediaUseCases) {
      if (resolvedBanner.url) {
        await mediaUseCases.recordEntityMediaMetadata({
          secureUrl: resolvedBanner.url,
          publicId: resolvedBanner.uploaded?.publicId ?? resolvedBanner.publicId ?? null,
          assetId: resolvedBanner.uploaded?.assetId ?? null,
          provider: resolvedBanner.uploaded?.provider,
          folder: 'shops',
          format: resolvedBanner.uploaded?.format ?? null,
          width: resolvedBanner.uploaded?.width ?? null,
          height: resolvedBanner.uploaded?.height ?? null,
          bytes: resolvedBanner.uploaded?.bytes ?? null,
          altText: createPayload.banner_alt_text ?? createdShop.name ?? null,
          entityType: 'shop',
          entityId: createdShop.id,
          slot: 'banner',
          uploadedBy: input.owner_id,
        });
      }
      if (resolvedLogo.url) {
        await mediaUseCases.recordEntityMediaMetadata({
          secureUrl: resolvedLogo.url,
          publicId: resolvedLogo.uploaded?.publicId ?? resolvedLogo.publicId ?? null,
          assetId: resolvedLogo.uploaded?.assetId ?? null,
          provider: resolvedLogo.uploaded?.provider,
          folder: 'shops/logos',
          format: resolvedLogo.uploaded?.format ?? null,
          width: resolvedLogo.uploaded?.width ?? null,
          height: resolvedLogo.uploaded?.height ?? null,
          bytes: resolvedLogo.uploaded?.bytes ?? null,
          altText: createPayload.logo_alt_text ?? `${createdShop.name} logo`,
          entityType: 'shop',
          entityId: createdShop.id,
          slot: 'logo',
          uploadedBy: input.owner_id,
        });
      }
    }

    if (createdShop?.id && galleryRows && galleryRows.length > 0 && shopRepository.replaceShopGallery) {
      createdShop.gallery_images = await shopRepository.replaceShopGallery(createdShop.id, galleryRows);
    }

    if (createdShop?.id) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SHOP_CREATED, {
          shopId: createdShop.id,
          shopName: createdShop.name || input.name,
          ownerId: input.owner_id,
          category: createdShop.category ?? input.category,
          location: createdShop.location ?? input.location,
        }),
      );
    }

    return createdShop;
  };
