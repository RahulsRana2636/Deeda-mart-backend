import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { ReviewImageUploadInput } from '../dto/ReviewDTO.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface UploadedReviewImage {
  imageUrl: string;
  publicId: string | null;
  mediaAssetId?: string | null;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  bytes?: number | null;
}

export const uploadReviewImages = async (params: {
  mediaStorage: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  uploadedBy?: string | null;
  entityId?: string | null;
  images: ReviewImageUploadInput[];
  folder: string;
  prefix: string;
  maxImages: number;
}): Promise<UploadedReviewImage[]> => {
  const { mediaStorage, mediaUseCases, uploadedBy, entityId, images, folder, prefix, maxImages } = params;

  if (images.length > maxImages) {
    throw new ValidationError(`At most ${maxImages} images can be attached to a review.`);
  }

  const uploaded: UploadedReviewImage[] = [];

  try {
    for (let i = 0; i < images.length; i += 1) {
      const img = images[i];
      if (img.imageDataUri && img.imageDataUri.trim() !== '') {
        const res = await mediaStorage.uploadImage({
          dataUri: img.imageDataUri.trim(),
          mimeType: img.mimeType,
          fileName: img.fileName,
          folder,
          publicId: `${prefix}_${Date.now()}_${i}`,
        });
        let mediaAssetId: string | null = null;
        if (mediaUseCases) {
          const asset = await mediaUseCases.recordEntityMediaMetadata({
            secureUrl: res.url,
            publicId: res.publicId,
            assetId: res.assetId ?? null,
            provider: res.provider,
            folder: 'reviews',
            format: res.format,
            width: res.width ?? null,
            height: res.height ?? null,
            bytes: res.bytes,
            entityType: 'review',
            entityId: entityId ?? null,
            slot: 'review_photo',
            uploadedBy: uploadedBy ?? null,
          });
          mediaAssetId = asset?.id ?? null;
        }
        uploaded.push({
          imageUrl: res.url,
          publicId: res.publicId,
          mediaAssetId,
          width: res.width ?? null,
          height: res.height ?? null,
          format: res.format,
          bytes: res.bytes,
        });
      } else if (img.imageUrl && /^https?:\/\//i.test(img.imageUrl.trim())) {
        uploaded.push({
          imageUrl: img.imageUrl.trim(),
          publicId: null,
        });
      }
    }
    return uploaded;
  } catch (err) {
    await cleanupReviewImages(mediaStorage, uploaded.map((u) => u.publicId));
    throw err;
  }
};

export const cleanupReviewImages = async (
  mediaStorage: MediaStoragePort,
  publicIds: Array<string | null | undefined>,
): Promise<void> => {
  const uniqueIds = Array.from(
    new Set(publicIds.filter((id): id is string => Boolean(id && id.trim()))),
  );
  await Promise.allSettled(uniqueIds.map((id) => mediaStorage.deleteImage(id)));
};
