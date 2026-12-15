import type { MediaAsset, MediaEntityType, MediaProvider } from '../../domain/entities/MediaAsset.js';

export interface CreateMediaAssetInput {
  publicId?: string | null;
  secureUrl: string;
  assetId?: string | null;
  provider: MediaProvider;
  folder: string;
  resourceType?: string;
  format?: string | null;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  altText?: string | null;
  entityType?: MediaEntityType;
  entityId?: string | null;
  slot?: string | null;
  uploadedBy?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ListMediaAssetsParams {
  folder?: string;
  entityType?: string;
  provider?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface MediaLibrarySummary {
  totalAssets: number;
  totalBytes: number;
  byEntityType: Record<string, number>;
  byProvider: Record<string, number>;
}

export interface PaginatedMediaAssets {
  items: MediaAsset[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: MediaLibrarySummary;
}

export interface MediaAssetRepository {
  create(input: CreateMediaAssetInput): Promise<MediaAsset>;
  findById(id: string): Promise<MediaAsset | null>;
  findByPublicId(publicId: string): Promise<MediaAsset | null>;
  list(params: ListMediaAssetsParams): Promise<PaginatedMediaAssets>;
  updateMetadata(
    id: string,
    patch: {
      altText?: string | null;
      entityType?: MediaEntityType;
      entityId?: string | null;
      slot?: string | null;
      metadata?: Record<string, unknown>;
    },
  ): Promise<MediaAsset>;
  deactivate(id: string): Promise<void>;
}
