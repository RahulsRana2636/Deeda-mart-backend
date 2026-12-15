import type { MediaStoragePort, UploadImageResult } from './MediaStoragePort.js';
import { extractCloudinaryPublicId } from './CloudinaryMediaAdapter.js';
import { ValidationError } from '../../shared/errors/DomainErrors.js';
import { logger } from '../../shared/logger/Logger.js';

export interface ResolveEntityImageUrlParams {
  value: string | null | undefined;
  folder: 'products' | 'shops' | 'wholesalers' | 'avatars' | 'cms' | 'categories' | 'brands' | string;
  publicIdPrefix?: string;
  mediaStorage?: MediaStoragePort;
}

export interface ResolvedImageAsset {
  url: string | null | undefined;
  uploaded?: UploadImageResult;
  publicId?: string | null;
}

export async function resolveEntityImageAsset({
  value,
  folder,
  publicIdPrefix,
  mediaStorage,
}: ResolveEntityImageUrlParams): Promise<ResolvedImageAsset> {
  if (value === undefined || value === null) {
    return { url: value };
  }

  const trimmed = value.trim();
  if (trimmed === '') {
    return { url: '' };
  }

  if (/^data:image\//i.test(trimmed)) {
    if (!mediaStorage) {
      throw new ValidationError('Media storage is not configured to upload image files.');
    }

    const prefix = publicIdPrefix ? `${publicIdPrefix}_` : '';
    const uploaded = await mediaStorage.uploadImage({
      dataUri: trimmed,
      folder,
      publicId: `${prefix}${Date.now()}`,
    });
    return {
      url: uploaded.url,
      uploaded,
      publicId: uploaded.publicId,
    };
  }

  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('/')) {
    throw new ValidationError('Image URL must be a valid http(s) URL or uploaded image file.');
  }

  return {
    url: trimmed,
    publicId: extractCloudinaryPublicId(trimmed),
  };
}

/**
 * Resolves an incoming image field only AFTER entity validation has passed:
 * - Empty / undefined -> returned unchanged
 * - data:image/* base64 URI -> uploaded to Cloudinary inside the target folder
 * - http(s):// or / path -> validated and returned unchanged
 */
export async function resolveEntityImageUrl(
  params: ResolveEntityImageUrlParams,
): Promise<string | null | undefined> {
  const resolved = await resolveEntityImageAsset(params);
  return resolved.url;
}

export async function cleanupReplacedCloudinaryImage(params: {
  previousUrl?: string | null;
  nextUrl?: string | null;
  cloudName?: string;
  mediaStorage?: MediaStoragePort;
}): Promise<void> {
  const { previousUrl, nextUrl, cloudName, mediaStorage } = params;
  if (!previousUrl || !mediaStorage) return;

  const prevTrimmed = previousUrl.trim();
  const nextTrimmed = (nextUrl || '').trim();
  if (!prevTrimmed || prevTrimmed === nextTrimmed) return;

  const publicId = extractCloudinaryPublicId(prevTrimmed, cloudName);
  if (!publicId) return;

  try {
    await mediaStorage.deleteImage(publicId);
  } catch (err) {
    logger.warn('Failed to clean up previous Cloudinary asset', {
      publicId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
