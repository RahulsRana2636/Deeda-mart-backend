import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { extractCloudinaryPublicId } from '../../../../infrastructure/media/CloudinaryMediaAdapter.js';
import {
  buildPresetDeliveryUrls,
  type MediaTransformPreset,
} from '../../../../infrastructure/media/cloudinaryUrl.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import {
  normalizeEntityType,
  normalizeMediaFolder,
  sanitizeAltText,
  type MediaAsset,
  type MediaEntityType,
  type MediaProvider,
} from '../../domain/entities/MediaAsset.js';
import type {
  ListMediaAssetsParams,
  MediaAssetRepository,
  PaginatedMediaAssets,
} from '../ports/MediaAssetRepository.js';

export interface MediaUseCasesDependencies {
  mediaAssetRepository: MediaAssetRepository;
  mediaStorage: MediaStoragePort;
  cloudinaryCloudName?: string;
}

export interface UploadMediaAssetInput {
  imageDataUri?: string;
  imageUrl?: string;
  fileName?: string;
  mimeType?: string;
  folder?: string;
  publicIdPrefix?: string;
  altText?: string | null;
  entityType?: string;
  entityId?: string | null;
  slot?: string | null;
  uploadedBy?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UploadMediaAssetOutput {
  asset: MediaAsset;
  deliveryUrls: Record<MediaTransformPreset, string>;
}

export interface RegisterMediaAssetInput {
  secureUrl: string;
  publicId?: string | null;
  assetId?: string | null;
  provider?: MediaProvider;
  folder?: string;
  format?: string | null;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  altText?: string | null;
  entityType?: string;
  entityId?: string | null;
  slot?: string | null;
  uploadedBy?: string | null;
  metadata?: Record<string, unknown>;
}

export interface MediaUseCases {
  uploadMediaAsset(input: UploadMediaAssetInput): Promise<UploadMediaAssetOutput>;
  createUploadSignature(params: { folder?: string; publicIdPrefix?: string }): ReturnType<
    NonNullable<MediaStoragePort['createSignedUploadParams']>
  >;
  registerMediaAsset(input: RegisterMediaAssetInput): Promise<UploadMediaAssetOutput>;
  listMediaAssets(params: ListMediaAssetsParams): Promise<PaginatedMediaAssets>;
  updateMediaAsset(
    id: string,
    patch: { altText?: string | null; entityType?: string; entityId?: string | null; slot?: string | null },
    actor: { id?: string; role?: string },
  ): Promise<MediaAsset>;
  deleteMediaAsset(id: string, actor: { id?: string; role?: string }): Promise<{ deleted: boolean }>;
  recordEntityMediaMetadata(input: RegisterMediaAssetInput): Promise<MediaAsset | null>;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

const SMALL_UPLOAD_FOLDERS = new Set(['avatars', 'reviews', 'returns', 'support']);

const hasAllowedImageMagicBytes = (buf: Buffer): boolean => {
  if (buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // GIF: 47 49 46 38
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WEBP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true;
  // AVIF / HEIF: ....ftypavif or ....ftypavis
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  return false;
};

const validateImageDataUri = (dataUri: string, folder: string): void => {
  const match = /^data:([^;,]+);base64,(.+)$/i.exec(dataUri.trim());
  if (!match) {
    throw new ValidationError('Invalid image data URI format. Expected base64-encoded image.');
  }
  const mime = match[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    throw new ValidationError(`Unsupported image MIME type: ${mime}. Allowed: JPEG, PNG, WebP, AVIF, GIF.`);
  }
  const rawBuffer = Buffer.from(match[2], 'base64');
  const maxBytes = SMALL_UPLOAD_FOLDERS.has(folder) ? 5 * 1024 * 1024 : 10 * 1024 * 1024;
  if (rawBuffer.length === 0 || rawBuffer.length > maxBytes) {
    throw new ValidationError(`Image size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }
  if (!hasAllowedImageMagicBytes(rawBuffer)) {
    throw new ValidationError('Uploaded file content does not match a valid image signature.');
  }
};

const assertSafeMediaUrl = (rawUrl: string): void => {
  if (rawUrl.startsWith('/') || /^data:image\//i.test(rawUrl)) return;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError('Invalid media URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError('Media URL must use http or https.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    throw new ValidationError('Media URL host is not permitted.');
  }
};

export const createMediaUseCases = ({
  mediaAssetRepository,
  mediaStorage,
  cloudinaryCloudName,
}: MediaUseCasesDependencies): MediaUseCases => ({
  async uploadMediaAsset(input) {
    const folder = normalizeMediaFolder(input.folder);
    const entityType = normalizeEntityType(input.entityType);
    const altText = sanitizeAltText(input.altText);

    if (input.imageDataUri && input.imageDataUri.trim() !== '') {
      validateImageDataUri(input.imageDataUri, folder);
      const prefix = input.publicIdPrefix ? `${input.publicIdPrefix.trim()}_` : '';
      const uploaded = await mediaStorage.uploadImage({
        dataUri: input.imageDataUri,
        mimeType: input.mimeType,
        fileName: input.fileName,
        folder,
        publicId: `${prefix}${Date.now()}`,
      });

      const asset = await mediaAssetRepository.create({
        publicId: uploaded.publicId,
        secureUrl: uploaded.url,
        assetId: uploaded.assetId ?? null,
        provider: uploaded.provider,
        folder,
        resourceType: uploaded.resourceType || 'image',
        format: uploaded.format,
        width: uploaded.width ?? null,
        height: uploaded.height ?? null,
        bytes: uploaded.bytes,
        altText,
        entityType,
        entityId: input.entityId ?? null,
        slot: input.slot ?? null,
        uploadedBy: input.uploadedBy ?? null,
        metadata: input.metadata || {},
      });

      return {
        asset,
        deliveryUrls: buildPresetDeliveryUrls(asset.secureUrl),
      };
    }

    if (input.imageUrl && input.imageUrl.trim() !== '') {
      return this.registerMediaAsset({
        secureUrl: input.imageUrl.trim(),
        folder,
        altText,
        entityType,
        entityId: input.entityId ?? null,
        slot: input.slot ?? null,
        uploadedBy: input.uploadedBy ?? null,
        metadata: input.metadata || {},
      });
    }

    throw new ValidationError('Either imageDataUri or imageUrl is required.');
  },

  createUploadSignature({ folder, publicIdPrefix }) {
    const normalizedFolder = normalizeMediaFolder(folder);
    if (!mediaStorage.createSignedUploadParams) {
      throw new ValidationError('Signed upload generation is not supported by the active media adapter.');
    }
    const prefix = publicIdPrefix ? `${publicIdPrefix.trim()}_` : '';
    return mediaStorage.createSignedUploadParams({
      folder: normalizedFolder,
      publicId: `${prefix}${Date.now()}`,
    });
  },

  async registerMediaAsset(input) {
    const url = (input.secureUrl || '').trim();
    if (!url) {
      throw new ValidationError('secureUrl is required.');
    }
    if (!/^https?:\/\//i.test(url) && !url.startsWith('/') && !/^data:image\//i.test(url)) {
      throw new ValidationError('secureUrl must be a valid http(s) URL.');
    }
    assertSafeMediaUrl(url);

    const folder = normalizeMediaFolder(input.folder);
    const entityType = normalizeEntityType(input.entityType);
    const altText = sanitizeAltText(input.altText);
    const extractedPublicId =
      input.publicId?.trim() || extractCloudinaryPublicId(url, cloudinaryCloudName) || null;
    const provider: MediaProvider =
      input.provider || (extractedPublicId ? 'cloudinary' : url.startsWith('data:') ? 'mock_fallback' : 'external');

    if (extractedPublicId) {
      const existing = await mediaAssetRepository.findByPublicId(extractedPublicId);
      if (existing) {
        return {
          asset: existing,
          deliveryUrls: buildPresetDeliveryUrls(existing.secureUrl),
        };
      }
    }

    const asset = await mediaAssetRepository.create({
      publicId: extractedPublicId,
      secureUrl: url,
      assetId: input.assetId ?? null,
      provider,
      folder,
      resourceType: 'image',
      format: input.format ?? null,
      width: input.width ?? null,
      height: input.height ?? null,
      bytes: input.bytes ?? null,
      altText,
      entityType,
      entityId: input.entityId ?? null,
      slot: input.slot ?? null,
      uploadedBy: input.uploadedBy ?? null,
      metadata: input.metadata || {},
    });

    return {
      asset,
      deliveryUrls: buildPresetDeliveryUrls(asset.secureUrl),
    };
  },

  async listMediaAssets(params) {
    return mediaAssetRepository.list(params);
  },

  async updateMediaAsset(id, patch, actor) {
    const existing = await mediaAssetRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('Media asset not found.');
    }
    if (actor.role !== 'admin' && existing.uploadedBy && existing.uploadedBy !== actor.id) {
      throw new ForbiddenError('You do not have permission to edit this media asset.');
    }

    return mediaAssetRepository.updateMetadata(id, {
      ...(patch.altText !== undefined ? { altText: sanitizeAltText(patch.altText) } : {}),
      ...(patch.entityType !== undefined
        ? { entityType: normalizeEntityType(patch.entityType) as MediaEntityType }
        : {}),
      ...(patch.entityId !== undefined ? { entityId: patch.entityId } : {}),
      ...(patch.slot !== undefined ? { slot: patch.slot } : {}),
    });
  },

  async deleteMediaAsset(id, actor) {
    const existing = await mediaAssetRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('Media asset not found.');
    }
    if (actor.role !== 'admin' && existing.uploadedBy && existing.uploadedBy !== actor.id) {
      throw new ForbiddenError('You do not have permission to delete this media asset.');
    }

    if (existing.publicId && existing.provider === 'cloudinary') {
      await mediaStorage.deleteImage(existing.publicId).catch(() => false);
    }

    await mediaAssetRepository.deactivate(id);
    return { deleted: true };
  },

  async recordEntityMediaMetadata(input) {
    try {
      const { asset } = await this.registerMediaAsset(input);
      return asset;
    } catch {
      return null;
    }
  },
});
