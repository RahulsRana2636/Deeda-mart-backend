import type { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../../../../shared/errors/AppError.js';
import { NotFoundError } from '../../../../shared/errors/DomainErrors.js';
import type { MediaAsset } from '../../domain/entities/MediaAsset.js';
import type {
  CreateMediaAssetInput,
  ListMediaAssetsParams,
  MediaAssetRepository,
  PaginatedMediaAssets,
} from '../../application/ports/MediaAssetRepository.js';

const mapMediaAsset = (row: any): MediaAsset => ({
  id: row.id,
  publicId: row.public_id ?? null,
  secureUrl: row.secure_url,
  assetId: row.asset_id ?? null,
  provider: row.provider,
  folder: row.folder,
  resourceType: row.resource_type || 'image',
  format: row.format ?? null,
  width: row.width !== null && row.width !== undefined ? Number(row.width) : null,
  height: row.height !== null && row.height !== undefined ? Number(row.height) : null,
  bytes: row.bytes !== null && row.bytes !== undefined ? Number(row.bytes) : null,
  altText: row.alt_text ?? null,
  entityType: row.entity_type || 'unassigned',
  entityId: row.entity_id ?? null,
  slot: row.slot ?? null,
  uploadedBy: row.uploaded_by ?? null,
  isActive: row.is_active !== false,
  metadata: (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, unknown>,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const createSupabaseMediaAssetRepository = (supabase: SupabaseClient): MediaAssetRepository => ({
  async create(input: CreateMediaAssetInput): Promise<MediaAsset> {
    const { data, error } = await supabase
      .from('media_assets')
      .insert([
        {
          public_id: input.publicId ?? null,
          secure_url: input.secureUrl,
          asset_id: input.assetId ?? null,
          provider: input.provider,
          folder: input.folder,
          resource_type: input.resourceType || 'image',
          format: input.format ?? null,
          width: input.width ?? null,
          height: input.height ?? null,
          bytes: input.bytes ?? null,
          alt_text: input.altText ?? null,
          entity_type: input.entityType || 'unassigned',
          entity_id: input.entityId ?? null,
          slot: input.slot ?? null,
          uploaded_by: input.uploadedBy ?? null,
          metadata: input.metadata || {},
        },
      ])
      .select()
      .single();

    if (error) {
      throw new AppError(`Failed to persist media asset metadata: ${error.message}`, 500);
    }
    return mapMediaAsset(data);
  },

  async findById(id: string): Promise<MediaAsset | null> {
    const { data, error } = await supabase
      .from('media_assets')
      .select('*')
      .eq('id', id)
      .eq('is_active', true)
      .maybeSingle();

    if (error) throw new AppError(`Failed to fetch media asset: ${error.message}`, 500);
    return data ? mapMediaAsset(data) : null;
  },

  async findByPublicId(publicId: string): Promise<MediaAsset | null> {
    const { data, error } = await supabase
      .from('media_assets')
      .select('*')
      .eq('public_id', publicId)
      .eq('is_active', true)
      .maybeSingle();

    if (error) throw new AppError(`Failed to look up media asset: ${error.message}`, 500);
    return data ? mapMediaAsset(data) : null;
  },

  async list(params: ListMediaAssetsParams): Promise<PaginatedMediaAssets> {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 24));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from('media_assets')
      .select('*', { count: 'exact' })
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    if (params.folder && params.folder !== 'all') {
      query = query.ilike('folder', `${params.folder.trim()}%`);
    }
    if (params.entityType && params.entityType !== 'all') {
      query = query.eq('entity_type', params.entityType.trim());
    }
    if (params.provider && params.provider !== 'all') {
      query = query.eq('provider', params.provider.trim());
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      query = query.or(`public_id.ilike.%${q}%,alt_text.ilike.%${q}%,secure_url.ilike.%${q}%,folder.ilike.%${q}%`);
    }

    const [{ data, error, count }, { data: summaryRows }] = await Promise.all([
      query.range(from, to),
      supabase
        .from('media_assets')
        .select('entity_type, provider, bytes')
        .eq('is_active', true),
    ]);

    if (error) {
      throw new AppError(`Failed to list media assets: ${error.message}`, 500);
    }

    const byEntityType: Record<string, number> = {};
    const byProvider: Record<string, number> = {};
    let totalBytes = 0;

    for (const row of summaryRows || []) {
      const et = String(row.entity_type || 'unassigned');
      const pv = String(row.provider || 'cloudinary');
      byEntityType[et] = (byEntityType[et] || 0) + 1;
      byProvider[pv] = (byProvider[pv] || 0) + 1;
      totalBytes += Number(row.bytes || 0);
    }

    const total = count || 0;
    return {
      items: (data || []).map(mapMediaAsset),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        totalAssets: (summaryRows || []).length,
        totalBytes,
        byEntityType,
        byProvider,
      },
    };
  },

  async updateMetadata(id, patch): Promise<MediaAsset> {
    const updatePayload: Record<string, unknown> = {};
    if (patch.altText !== undefined) updatePayload.alt_text = patch.altText;
    if (patch.entityType !== undefined) updatePayload.entity_type = patch.entityType;
    if (patch.entityId !== undefined) updatePayload.entity_id = patch.entityId;
    if (patch.slot !== undefined) updatePayload.slot = patch.slot;
    if (patch.metadata !== undefined) updatePayload.metadata = patch.metadata;

    const { data, error } = await supabase
      .from('media_assets')
      .update(updatePayload)
      .eq('id', id)
      .eq('is_active', true)
      .select()
      .maybeSingle();

    if (error) throw new AppError(`Failed to update media metadata: ${error.message}`, 500);
    if (!data) throw new NotFoundError('Media asset not found.');
    return mapMediaAsset(data);
  },

  async deactivate(id: string): Promise<void> {
    const { error } = await supabase
      .from('media_assets')
      .update({ is_active: false })
      .eq('id', id);

    if (error) throw new AppError(`Failed to deactivate media asset: ${error.message}`, 500);
  },
});
