import { SupabaseClient } from '@supabase/supabase-js';
import {
  ShopRepository,
  CreateShopInput,
  UpdateShopInput,
  ShopVerificationLog,
  ShopGalleryImageRecord,
  UpsertShopGalleryImageRow,
} from '../../application/ports/ShopRepository.js';
import { AppError } from '../../../../shared/errors/AppError.js';
import { ForbiddenError, NotFoundError } from '../../../../shared/errors/DomainErrors.js';

const sortShopGallery = (images: unknown): ShopGalleryImageRecord[] => {
  if (!Array.isArray(images)) return [];
  return [...images].sort((a: any, b: any) => {
    const diff = Number(a?.sort_order ?? 0) - Number(b?.sort_order ?? 0);
    if (diff !== 0) return diff;
    return String(a?.created_at || '').localeCompare(String(b?.created_at || ''));
  });
};

export const createSupabaseShopRepository = (supabase: SupabaseClient): ShopRepository => ({
  async create(data: CreateShopInput): Promise<any> {
    const payload = { ...data };
    if (!payload.category_id && payload.category) {
      const { data: cat } = await supabase
        .from('categories')
        .select('id')
        .ilike('name', payload.category.trim())
        .maybeSingle();
      if (cat?.id) payload.category_id = cat.id;
    }

    const { data: created, error } = await supabase
      .from('shops')
      .insert([payload])
      .select()
      .single();

    if (error) throw new AppError(`Failed to create shop: ${error.message}`, 500);
    return created;
  },

  async findAll(): Promise<any[]> {
    const { data, error } = await supabase
      .from('shops')
      .select('*, gallery_images:shop_gallery_images(id, shop_id, media_asset_id, image_url, public_id, alt_text, caption, sort_order, width, height, format, bytes, created_at)')
      .order('created_at', { ascending: false });

    if (error) throw new AppError(`Failed to fetch shops: ${error.message}`, 500);
    return (data || []).map((row: any) => ({
      ...row,
      gallery_images: sortShopGallery(row.gallery_images),
    }));
  },

  async findById(id: string): Promise<any | null> {
    const { data, error } = await supabase
      .from('shops')
      .select('*, gallery_images:shop_gallery_images(id, shop_id, media_asset_id, image_url, public_id, alt_text, caption, sort_order, width, height, format, bytes, created_at)')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new AppError(`Failed to fetch shop: ${error.message}`, 500);
    if (!data) return null;
    return {
      ...data,
      gallery_images: sortShopGallery((data as any).gallery_images),
    };
  },

  async findByOwnerId(ownerId: string): Promise<any[]> {
    const { data, error } = await supabase
      .from('shops')
      .select('*, gallery_images:shop_gallery_images(id, shop_id, media_asset_id, image_url, public_id, alt_text, caption, sort_order, width, height, format, bytes, created_at)')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false });

    if (error) throw new AppError(`Failed to fetch merchant shops: ${error.message}`, 500);
    return (data || []).map((row: any) => ({
      ...row,
      gallery_images: sortShopGallery(row.gallery_images),
    }));
  },

  async update(id: string, data: UpdateShopInput): Promise<any> {
    const { data: updated, error } = await supabase
      .from('shops')
      .update(data)
      .eq('id', id)
      .select()
      .single();

    if (error) throw new AppError(`Failed to update shop: ${error.message}`, 500);
    return updated;
  },

  async delete(id: string): Promise<void> {
    const { error } = await supabase
      .from('shops')
      .delete()
      .eq('id', id);

    if (error) throw new AppError(`Failed to delete shop: ${error.message}`, 500);
  },

  async count(): Promise<number> {
    const { count, error } = await supabase
      .from('shops')
      .select('*', { count: 'exact', head: true });

    if (error) throw new AppError(`Failed to count shops: ${error.message}`, 500);
    return count || 0;
  },

  async findVerificationQueue(params) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from('shops')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (params.status && params.status !== 'all') {
      const statuses = params.status
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (statuses.length === 1) {
        query = query.eq('verification_status', statuses[0]);
      } else if (statuses.length > 1) {
        query = query.in('verification_status', statuses);
      }
    }

    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      query = query.or(`name.ilike.%${q}%,gstin.ilike.%${q}%,pan.ilike.%${q}%,location.ilike.%${q}%`);
    }

    const { data, error, count } = await query.range(from, to);
    if (error) throw new AppError(`Failed to fetch shop verification queue: ${error.message}`, 500);

    const rows = data || [];
    const ownerIds = Array.from(new Set(rows.map((s: any) => s.owner_id).filter(Boolean)));
    const ownersMap = new Map<string, { name: string | null; email: string | null }>();
    if (ownerIds.length > 0) {
      const [{ data: usersData }, { data: profilesData }] = await Promise.all([
        supabase.from('users').select('id, email').in('id', ownerIds),
        supabase.from('profiles').select('id, name').in('id', ownerIds),
      ]);
      for (const u of usersData || []) {
        ownersMap.set(u.id, { email: u.email ?? null, name: null });
      }
      for (const p of profilesData || []) {
        const prev = ownersMap.get(p.id) || { email: null, name: null };
        ownersMap.set(p.id, { ...prev, name: p.name ?? null });
      }
    }

    const items = rows.map((row: any) => {
      const owner = ownersMap.get(row.owner_id);
      return {
        ...row,
        owner_name: owner?.name || null,
        owner_email: owner?.email || null,
      };
    });

    const total = count || 0;
    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async verifyShop({ shopId, actorId, decision, notes, reason, setActive }) {
    const existing = await this.findById(shopId);
    if (!existing) throw new NotFoundError('Shop not found');

    const previousStatus = existing.verification_status || 'pending';
    const nextIsActive =
      setActive !== undefined
        ? setActive
        : decision === 'verified'
          ? true
          : decision === 'suspended' || decision === 'rejected'
            ? false
            : existing.is_active;

    const patch: Record<string, any> = {
      verification_status: decision,
      verification_notes: notes ?? existing.verification_notes ?? null,
      rejection_reason: decision === 'rejected' || decision === 'suspended' ? (reason ?? null) : null,
      is_active: nextIsActive,
    };

    if (decision === 'verified') {
      patch.verified_by = actorId;
      patch.verified_at = new Date().toISOString();
    }

    const { data: updated, error } = await supabase
      .from('shops')
      .update(patch)
      .eq('id', shopId)
      .select()
      .single();

    if (error) throw new AppError(`Failed to update shop verification: ${error.message}`, 500);

    await supabase.from('shop_verification_logs').insert([
      {
        shop_id: shopId,
        previous_status: previousStatus,
        new_status: decision,
        actor_id: actorId,
        notes: notes ?? null,
        reason: reason ?? null,
        kyc_snapshot: {
          gstin: existing.gstin ?? null,
          pan: existing.pan ?? null,
          legal_name: existing.legal_name ?? null,
          kyc_documents: existing.kyc_documents ?? [],
        },
      },
    ]);

    return updated;
  },

  async submitKycDocuments({ shopId, ownerId, isAdmin, kycDocuments, notes }) {
    const existing = await this.findById(shopId);
    if (!existing) throw new NotFoundError('Shop not found');
    if (!isAdmin && existing.owner_id !== ownerId) {
      throw new ForbiddenError('You do not own this shop');
    }

    const previousStatus = existing.verification_status || 'pending';
    const nextStatus = previousStatus === 'verified' ? 'verified' : 'under_review';

    const { data: updated, error } = await supabase
      .from('shops')
      .update({
        kyc_documents: kycDocuments,
        verification_status: nextStatus,
        verification_notes: notes ?? existing.verification_notes ?? null,
      })
      .eq('id', shopId)
      .select()
      .single();

    if (error) throw new AppError(`Failed to submit KYC documents: ${error.message}`, 500);

    await supabase.from('shop_verification_logs').insert([
      {
        shop_id: shopId,
        previous_status: previousStatus,
        new_status: nextStatus,
        actor_id: ownerId,
        notes: notes ?? 'KYC documents submitted for review',
        kyc_snapshot: { kyc_documents: kycDocuments },
      },
    ]);

    return updated;
  },

  async findVerificationLogs(shopId: string): Promise<ShopVerificationLog[]> {
    const { data, error } = await supabase
      .from('shop_verification_logs')
      .select('*')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false });

    if (error) throw new AppError(`Failed to fetch verification logs: ${error.message}`, 500);
    return (data || []) as ShopVerificationLog[];
  },

  async listShopGallery(shopId: string): Promise<ShopGalleryImageRecord[]> {
    const { data, error } = await supabase
      .from('shop_gallery_images')
      .select('*')
      .eq('shop_id', shopId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) throw new AppError(`Failed to fetch shop gallery: ${error.message}`, 500);
    return (data || []) as ShopGalleryImageRecord[];
  },

  async replaceShopGallery(shopId: string, images: UpsertShopGalleryImageRow[]): Promise<ShopGalleryImageRecord[]> {
    const { error: delErr } = await supabase
      .from('shop_gallery_images')
      .delete()
      .eq('shop_id', shopId);

    if (delErr) throw new AppError(`Failed to replace shop gallery: ${delErr.message}`, 500);
    if (images.length === 0) return [];

    const payload = images.map((img, idx) => ({
      shop_id: shopId,
      media_asset_id: img.media_asset_id ?? null,
      image_url: img.image_url,
      public_id: img.public_id ?? null,
      alt_text: img.alt_text ?? null,
      caption: img.caption ?? null,
      sort_order: img.sort_order ?? idx,
      width: img.width ?? null,
      height: img.height ?? null,
      format: img.format ?? null,
      bytes: img.bytes ?? null,
    }));

    const { data, error } = await supabase
      .from('shop_gallery_images')
      .insert(payload)
      .select();

    if (error) throw new AppError(`Failed to save shop gallery: ${error.message}`, 500);
    return sortShopGallery(data);
  },

  async addShopGalleryImage(shopId: string, image: UpsertShopGalleryImageRow): Promise<ShopGalleryImageRecord> {
    const { data, error } = await supabase
      .from('shop_gallery_images')
      .insert([
        {
          shop_id: shopId,
          media_asset_id: image.media_asset_id ?? null,
          image_url: image.image_url,
          public_id: image.public_id ?? null,
          alt_text: image.alt_text ?? null,
          caption: image.caption ?? null,
          sort_order: image.sort_order ?? 0,
          width: image.width ?? null,
          height: image.height ?? null,
          format: image.format ?? null,
          bytes: image.bytes ?? null,
        },
      ])
      .select()
      .single();

    if (error) throw new AppError(`Failed to add shop gallery image: ${error.message}`, 500);
    return data as ShopGalleryImageRecord;
  },

  async reorderShopGallery(shopId: string, orderedImageIds: string[]): Promise<ShopGalleryImageRecord[]> {
    await Promise.all(
      orderedImageIds.map((imgId, idx) =>
        supabase
          .from('shop_gallery_images')
          .update({ sort_order: idx })
          .eq('id', imgId)
          .eq('shop_id', shopId),
      ),
    );
    return this.listShopGallery!(shopId);
  },

  async updateShopGalleryImage(shopId: string, imageId: string, patch) {
    const updatePayload: Record<string, unknown> = {};
    if (patch.alt_text !== undefined) updatePayload.alt_text = patch.alt_text;
    if (patch.caption !== undefined) updatePayload.caption = patch.caption;
    if (patch.sort_order !== undefined) updatePayload.sort_order = patch.sort_order;

    const { data, error } = await supabase
      .from('shop_gallery_images')
      .update(updatePayload)
      .eq('id', imageId)
      .eq('shop_id', shopId)
      .select()
      .maybeSingle();

    if (error) throw new AppError(`Failed to update shop gallery image: ${error.message}`, 500);
    if (!data) throw new NotFoundError('Shop gallery image not found');
    return data as ShopGalleryImageRecord;
  },

  async deleteShopGalleryImage(shopId: string, imageId: string): Promise<ShopGalleryImageRecord | null> {
    const { data, error } = await supabase
      .from('shop_gallery_images')
      .delete()
      .eq('id', imageId)
      .eq('shop_id', shopId)
      .select()
      .maybeSingle();

    if (error) throw new AppError(`Failed to delete shop gallery image: ${error.message}`, 500);
    return (data as ShopGalleryImageRecord) || null;
  },
});
