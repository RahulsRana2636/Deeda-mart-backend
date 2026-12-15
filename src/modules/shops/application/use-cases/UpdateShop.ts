import { ShopRepository, UpdateShopInput } from '../ports/ShopRepository.js';
import { validateShopInput } from '../../domain/entities/Shop.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import {
  resolveEntityImageAsset,
  cleanupReplacedCloudinaryImage,
} from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { sanitizeAltText } from '../../../media/domain/entities/MediaAsset.js';
import { resolveShopGalleryPayload } from './ShopGalleryUseCases.js';

export interface UpdateShopDependencies {
  shopRepository: ShopRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  cloudinaryCloudName?: string;
}

export const createUpdateShop =
  ({ shopRepository, mediaStorage, mediaUseCases, cloudinaryCloudName }: UpdateShopDependencies) =>
  async (id: string, input: UpdateShopInput): Promise<any> => {
    const { normalizedGstin, normalizedPan, resolvedStateCode } = validateShopInput({
      name: input.name,
      gstin: input.gstin,
      gst_registration_type: input.gst_registration_type,
      pan: input.pan,
      state: input.state || input.location,
      state_code: input.state_code,
    });

    const needsExisting =
      input.banner_url !== undefined ||
      input.logo_url !== undefined ||
      Array.isArray(input.gallery_images);
    const existingShop = needsExisting ? await shopRepository.findById(id) : null;

    const resolvedBanner =
      input.banner_url !== undefined
        ? await resolveEntityImageAsset({
            value: input.banner_url,
            folder: 'shops',
            publicIdPrefix: `shop_banner_${id.slice(0, 8)}`,
            mediaStorage,
          })
        : undefined;

    const resolvedLogo =
      input.logo_url !== undefined
        ? await resolveEntityImageAsset({
            value: input.logo_url,
            folder: 'shops/logos',
            publicIdPrefix: `shop_logo_${id.slice(0, 8)}`,
            mediaStorage,
          })
        : undefined;

    const galleryRows = Array.isArray(input.gallery_images)
      ? await resolveShopGalleryPayload({
          images: input.gallery_images,
          shopName: input.name ?? existingShop?.name,
          shopId: id,
          ownerId: existingShop?.owner_id ?? input.owner_id ?? null,
          mediaStorage,
          mediaUseCases,
        })
      : undefined;

    const updatePayload: UpdateShopInput = {
      ...input,
      ...(normalizedGstin !== undefined ? { gstin: normalizedGstin } : {}),
      ...(normalizedPan !== undefined ? { pan: normalizedPan } : {}),
      ...(resolvedStateCode ? { state_code: resolvedStateCode } : {}),
      ...(resolvedBanner !== undefined
        ? {
            banner_url: resolvedBanner.url ?? '',
            banner_public_id: resolvedBanner.url ? (resolvedBanner.publicId ?? null) : null,
          }
        : {}),
      ...(input.banner_alt_text !== undefined
        ? { banner_alt_text: sanitizeAltText(input.banner_alt_text) }
        : {}),
      ...(resolvedLogo !== undefined
        ? {
            logo_url: resolvedLogo.url || null,
            logo_public_id: resolvedLogo.url ? (resolvedLogo.publicId ?? null) : null,
          }
        : {}),
      ...(input.logo_alt_text !== undefined
        ? { logo_alt_text: sanitizeAltText(input.logo_alt_text) }
        : {}),
    };
    delete updatePayload.gallery_images;

    const updated = await shopRepository.update(id, updatePayload);

    if (mediaUseCases) {
      if (resolvedBanner?.url) {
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
          altText: updatePayload.banner_alt_text ?? updated?.name ?? null,
          entityType: 'shop',
          entityId: id,
          slot: 'banner',
          uploadedBy: existingShop?.owner_id ?? null,
        });
      }
      if (resolvedLogo?.url) {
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
          altText: updatePayload.logo_alt_text ?? `${updated?.name || 'Shop'} logo`,
          entityType: 'shop',
          entityId: id,
          slot: 'logo',
          uploadedBy: existingShop?.owner_id ?? null,
        });
      }
    }

    if (resolvedBanner !== undefined && existingShop?.banner_url) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: existingShop.banner_url,
        nextUrl: resolvedBanner.url,
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }

    if (resolvedLogo !== undefined && existingShop?.logo_url) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: existingShop.logo_url,
        nextUrl: resolvedLogo.url,
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }

    if (galleryRows !== undefined && shopRepository.replaceShopGallery) {
      const previousGallery = Array.isArray(existingShop?.gallery_images)
        ? existingShop.gallery_images
        : [];
      const savedGallery = await shopRepository.replaceShopGallery(id, galleryRows);
      if (updated) {
        updated.gallery_images = savedGallery;
      }
      const nextUrls = new Set(savedGallery.map((g) => g.image_url));
      for (const prev of previousGallery) {
        if (prev?.image_url && !nextUrls.has(prev.image_url)) {
          await cleanupReplacedCloudinaryImage({
            previousUrl: prev.image_url,
            nextUrl: '',
            cloudName: cloudinaryCloudName,
            mediaStorage,
          });
        }
      }
    }

    return updated;
  };
