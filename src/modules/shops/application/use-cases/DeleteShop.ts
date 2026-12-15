import { ShopRepository } from '../ports/ShopRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { cleanupReplacedCloudinaryImage } from '../../../../infrastructure/media/resolveMediaUrl.js';

export interface DeleteShopDependencies {
  shopRepository: ShopRepository;
  mediaStorage?: MediaStoragePort;
  cloudinaryCloudName?: string;
}

export const createDeleteShop =
  ({ shopRepository, mediaStorage, cloudinaryCloudName }: DeleteShopDependencies) =>
  async (id: string): Promise<void> => {
    const existing = mediaStorage ? await shopRepository.findById(id).catch(() => null) : null;
    await shopRepository.delete(id);
    if (existing?.banner_url) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: existing.banner_url,
        nextUrl: '',
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }
    if (existing?.logo_url) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: existing.logo_url,
        nextUrl: '',
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }
    if (Array.isArray(existing?.gallery_images)) {
      for (const img of existing.gallery_images) {
        if (img?.image_url) {
          await cleanupReplacedCloudinaryImage({
            previousUrl: img.image_url,
            nextUrl: '',
            cloudName: cloudinaryCloudName,
            mediaStorage,
          });
        }
      }
    }
  };
