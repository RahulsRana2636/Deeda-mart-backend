export type AllowedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface UploadImageInput {
  fileBuffer?: Buffer;
  dataUri?: string;
  mimeType?: string;
  fileName?: string;
  folder: string;
  publicId?: string;
  altText?: string;
}

export interface UploadImageResult {
  url: string;
  publicId: string;
  provider: 'cloudinary' | 'mock_fallback';
  bytes: number;
  format: string;
  assetId?: string;
  version?: number;
  width?: number;
  height?: number;
  resourceType?: 'image';
}

export interface SignedUploadParams {
  provider: 'cloudinary' | 'mock_fallback';
  cloudName: string;
  apiKey?: string;
  timestamp: number;
  signature?: string;
  folder: string;
  publicId: string;
  uploadUrl?: string;
}

export interface MediaStoragePort {
  isConfigured(): boolean;
  uploadImage(input: UploadImageInput): Promise<UploadImageResult>;
  deleteImage(publicId: string): Promise<boolean>;
  createSignedUploadParams?: (params: {
    folder: string;
    publicId?: string;
  }) => SignedUploadParams;
}
