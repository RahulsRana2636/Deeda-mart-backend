import crypto from 'node:crypto';
import type { MediaStoragePort, UploadImageInput, UploadImageResult } from './MediaStoragePort.js';
import { ValidationError, DomainError } from '../../shared/errors/DomainErrors.js';
import { logger } from '../../shared/logger/Logger.js';

export interface CloudinaryMediaConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  baseFolder?: string;
  mockFallback?: boolean;
  fetchFn?: typeof fetch;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function parseDataUriImage(dataUri: string): { buffer: Buffer; mimeType: string } {
  const trimmed = dataUri.trim();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (!match) {
    throw new ValidationError('Invalid image data URI. Supported formats: JPEG, PNG, WebP.');
  }

  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) {
    throw new ValidationError('Uploaded image cannot be empty.');
  }

  return { buffer, mimeType };
}

export function buildCloudinarySignature(
  params: Record<string, string | number>,
  apiSecret: string,
): string {
  const sortedEntries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`);

  const toSign = `${sortedEntries.join('&')}${apiSecret}`;
  return crypto.createHash('sha1').update(toSign).digest('hex');
}

export function extractCloudinaryPublicId(url: string, cloudName?: string): string | null {
  const trimmed = (url || '').trim();
  if (!trimmed || !trimmed.includes('res.cloudinary.com/')) return null;

  try {
    const parsed = new URL(trimmed);
    const segments = parsed.pathname.split('/').filter(Boolean);
    // Expected: /<cloud_name>/image/upload/(v12345/)?<public_id>.<ext>
    if (cloudName && segments[0] && segments[0] !== cloudName.trim()) {
      return null;
    }
    const uploadIdx = segments.indexOf('upload');
    if (uploadIdx === -1 || uploadIdx + 1 >= segments.length) {
      return null;
    }
    let rest = segments.slice(uploadIdx + 1);
    const versionIdx = rest.findIndex((seg) => /^v\d+$/.test(seg));
    if (versionIdx !== -1) {
      rest = rest.slice(versionIdx + 1);
    }
    if (rest.length === 0) return null;
    const joined = rest.join('/');
    return joined.replace(/\.[^/.]+$/, '');
  } catch {
    return null;
  }
}

export const createCloudinaryMediaAdapter = (cfg: CloudinaryMediaConfig): MediaStoragePort => {
  const cloudName = cfg.cloudName.trim();
  const apiKey = cfg.apiKey.trim();
  const apiSecret = cfg.apiSecret.trim();
  const baseFolder = (cfg.baseFolder || 'deeda-mart').replace(/^\/+|\/+$/g, '');
  const mockFallback = Boolean(cfg.mockFallback);
  const fetchImpl = cfg.fetchFn || fetch;

  const isConfigured = (): boolean => Boolean(cloudName && apiKey && apiSecret);

  const normalizeInput = (input: UploadImageInput): { buffer: Buffer; mimeType: string; ext: string } => {
    let buffer: Buffer;
    let mimeType: string;

    if (input.fileBuffer && input.fileBuffer.length > 0) {
      buffer = input.fileBuffer;
      mimeType = (input.mimeType || 'image/jpeg').toLowerCase();
      if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    } else if (input.dataUri && input.dataUri.trim() !== '') {
      const parsed = parseDataUriImage(input.dataUri);
      buffer = parsed.buffer;
      mimeType = parsed.mimeType;
    } else {
      throw new ValidationError('An image file or base64 data URI is required.');
    }

    const ext = MIME_TO_EXT[mimeType];
    if (!ext) {
      throw new ValidationError('Unsupported image format. Please upload a JPEG, PNG, or WebP image.');
    }

    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new ValidationError('Image exceeds the maximum allowed size of 5 MB.');
    }

    return { buffer, mimeType, ext };
  };

  return {
    isConfigured,

    async uploadImage(input: UploadImageInput): Promise<UploadImageResult> {
      const { buffer, mimeType, ext } = normalizeInput(input);
      const subFolder = input.folder.replace(/^\/+|\/+$/g, '');
      const fullFolder = subFolder.startsWith(baseFolder) ? subFolder : `${baseFolder}/${subFolder}`;
      const cleanPublicId = input.publicId?.trim() || `img_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

      if (!isConfigured()) {
        if (mockFallback) {
          const mockPublicId = `${fullFolder}/${cleanPublicId}`;
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><rect width="640" height="400" fill="#eef2ff"/><rect x="24" y="24" width="592" height="352" rx="16" fill="#ffffff" stroke="#c7d2fe" stroke-width="2"/><text x="320" y="180" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#312e81">Deeda-Mart Media (Dev Mock)</text><text x="320" y="220" text-anchor="middle" font-family="monospace" font-size="14" fill="#4f46e5">${mockPublicId}</text></svg>`;
          const fallbackUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

          logger.warn('Cloudinary credentials missing; using MOCK_MEDIA_FALLBACK for image upload', {
            publicId: mockPublicId,
          });

          return {
            url: fallbackUrl,
            publicId: mockPublicId,
            provider: 'mock_fallback',
            bytes: buffer.length,
            format: ext,
            width: 640,
            height: 400,
            resourceType: 'image',
          };
        }

        throw new ValidationError(
          'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are not configured.',
        );
      }

      const timestamp = Math.floor(Date.now() / 1000);
      const signature = buildCloudinarySignature(
        {
          folder: fullFolder,
          public_id: cleanPublicId,
          timestamp,
        },
        apiSecret,
      );

      const form = new FormData();
      const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
      form.append('file', blob, input.fileName || `${cleanPublicId}.${ext}`);
      form.append('api_key', apiKey);
      form.append('timestamp', String(timestamp));
      form.append('folder', fullFolder);
      form.append('public_id', cleanPublicId);
      form.append('signature', signature);

      const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        body: form,
      });

      const payload = (await response.json().catch(() => ({}))) as Record<string, any>;
      if (!response.ok || !payload.secure_url) {
        const message = payload?.error?.message || `Cloudinary upload failed with status ${response.status}`;
        throw new DomainError(message);
      }

      return {
        url: String(payload.secure_url),
        publicId: String(payload.public_id || `${fullFolder}/${cleanPublicId}`),
        provider: 'cloudinary',
        bytes: Number(payload.bytes || buffer.length),
        format: String(payload.format || ext),
        assetId: payload.asset_id ? String(payload.asset_id) : undefined,
        version: payload.version ? Number(payload.version) : undefined,
        width: payload.width ? Number(payload.width) : undefined,
        height: payload.height ? Number(payload.height) : undefined,
        resourceType: 'image',
      };
    },

    createSignedUploadParams({ folder, publicId }) {
      const subFolder = folder.replace(/^\/+|\/+$/g, '');
      const fullFolder = subFolder.startsWith(baseFolder) ? subFolder : `${baseFolder}/${subFolder}`;
      const cleanPublicId = publicId?.trim() || `img_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
      const timestamp = Math.floor(Date.now() / 1000);

      if (!isConfigured()) {
        if (mockFallback) {
          return {
            provider: 'mock_fallback',
            cloudName: 'mock_fallback',
            timestamp,
            folder: fullFolder,
            publicId: cleanPublicId,
          };
        }
        throw new ValidationError(
          'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are not configured.',
        );
      }

      const signature = buildCloudinarySignature(
        {
          folder: fullFolder,
          public_id: cleanPublicId,
          timestamp,
        },
        apiSecret,
      );

      return {
        provider: 'cloudinary',
        cloudName,
        apiKey,
        timestamp,
        signature,
        folder: fullFolder,
        publicId: cleanPublicId,
        uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
      };
    },

    async deleteImage(publicId: string): Promise<boolean> {
      const trimmedId = publicId.trim();
      if (!trimmedId || !isConfigured()) {
        return false;
      }

      const timestamp = Math.floor(Date.now() / 1000);
      const signature = buildCloudinarySignature(
        {
          public_id: trimmedId,
          timestamp,
        },
        apiSecret,
      );

      const form = new FormData();
      form.append('public_id', trimmedId);
      form.append('api_key', apiKey);
      form.append('timestamp', String(timestamp));
      form.append('signature', signature);

      const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`;
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        body: form,
      });

      if (!response.ok) return false;
      const payload = (await response.json().catch(() => ({}))) as Record<string, any>;
      return payload.result === 'ok' || payload.result === 'not found';
    },
  };
};
