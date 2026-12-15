import { SupabaseClient } from '@supabase/supabase-js';
import {
  ProductRepository,
  CreateProductInput,
  UpdateProductInput,
  ProductModerationLog,
  ProductImageRecord,
  UpsertProductImageRow,
} from '../../application/ports/ProductRepository.js';
import { PaginatedResult, PaginationParams } from '../../../../shared/types/common.types.js';
import { AppError } from '../../../../shared/errors/AppError.js';
import { NotFoundError } from '../../../../shared/errors/DomainErrors.js';

const sortProductImages = (images: unknown): ProductImageRecord[] => {
  if (!Array.isArray(images)) return [];
  return [...images].sort((a: any, b: any) => {
    if (Boolean(a?.is_primary) !== Boolean(b?.is_primary)) {
      return a?.is_primary ? -1 : 1;
    }
    const diff = Number(a?.sort_order ?? 0) - Number(b?.sort_order ?? 0);
    if (diff !== 0) return diff;
    return String(a?.created_at || '').localeCompare(String(b?.created_at || ''));
  });
};

const sanitizeProductData = (input: Record<string, any>): Record<string, any> => {
  const sanitized: Record<string, any> = {};

  if (input.name !== undefined) sanitized.name = input.name;
  if (input.sku !== undefined) sanitized.sku = input.sku;
  if (input.price !== undefined) sanitized.price = input.price;
  if (input.quantity !== undefined) sanitized.quantity = input.quantity;
  if (input.low_stock_threshold !== undefined) sanitized.low_stock_threshold = input.low_stock_threshold;
  if (input.track_inventory !== undefined) sanitized.track_inventory = input.track_inventory;
  if (input.brand !== undefined) sanitized.brand = input.brand;
  if (input.brand_id !== undefined) sanitized.brand_id = input.brand_id;
  if (input.description !== undefined) sanitized.description = input.description;
  if (input.category !== undefined) sanitized.category = input.category;
  if (input.category_id !== undefined) sanitized.category_id = input.category_id;

  const resolvedImageUrl = input.image_url !== undefined ? input.image_url : input.image;
  if (resolvedImageUrl !== undefined) sanitized.image_url = resolvedImageUrl;

  if (input.owner_id !== undefined) sanitized.owner_id = input.owner_id;
  if (input.shop_id !== undefined) sanitized.shop_id = input.shop_id;
  if (input.color !== undefined) sanitized.color = input.color;
  if (input.size !== undefined) sanitized.size = input.size;
  if (input.weight !== undefined) sanitized.weight = input.weight;
  if (input.height !== undefined) sanitized.height = input.height;
  if (input.width !== undefined) sanitized.width = input.width;
  if (input.depth !== undefined) sanitized.depth = input.depth;
  if (input.discount_price !== undefined) sanitized.discount_price = input.discount_price;
  if (input.availability !== undefined) sanitized.availability = input.availability;
  if (input.moderation_status !== undefined) sanitized.moderation_status = input.moderation_status;
  if (input.moderation_notes !== undefined) sanitized.moderation_notes = input.moderation_notes;
  if (input.is_deleted !== undefined) sanitized.is_deleted = input.is_deleted;
  if (input.updated_at !== undefined) sanitized.updated_at = input.updated_at;
  if (input.hsn_code !== undefined) sanitized.hsn_code = input.hsn_code;
  if (input.gst_rate !== undefined) sanitized.gst_rate = input.gst_rate;
  if (input.tax_category !== undefined) sanitized.tax_category = input.tax_category;
  if (input.is_tax_inclusive !== undefined) sanitized.is_tax_inclusive = input.is_tax_inclusive;

  return sanitized;
};

export const createSupabaseProductRepository = (supabase: SupabaseClient): ProductRepository => ({
  async create(data: CreateProductInput): Promise<any> {
    const payload = sanitizeProductData(data);
    if (!payload.category_id && payload.category) {
      const { data: cat } = await supabase
        .from('categories')
        .select('id')
        .ilike('name', String(payload.category).trim())
        .maybeSingle();
      if (cat?.id) payload.category_id = cat.id;
    }
    if (!payload.brand_id && payload.brand) {
      const { data: br } = await supabase
        .from('brands')
        .select('id')
        .ilike('name', String(payload.brand).trim())
        .maybeSingle();
      if (br?.id) payload.brand_id = br.id;
    }

    const { data: created, error } = await supabase
      .from('products')
      .insert([payload])
      .select();

    if (error) throw new AppError(`Failed to create product: ${error.message}`, 500);
    return created;
  },

  async findAll(options?: { inStockOnly?: boolean }): Promise<any[]> {
    let query = supabase
      .from('products')
      .select('*, shop:shops(id, is_active, verification_status), images:product_images(id, product_id, media_asset_id, image_url, public_id, alt_text, is_primary, sort_order, width, height, format, bytes, created_at)')
      .eq('is_deleted', false)
      .eq('moderation_status', 'approved')
      .order('created_at', { ascending: false });

    if (options?.inStockOnly) {
      query = query.neq('availability', 'Out of Stock').gt('available_quantity', 0);
    }

    const { data, error } = await query;

    if (error) throw new AppError(`Failed to fetch products: ${error.message}`, 500);

    return (data || [])
      .filter(
        (product: any) =>
          !product.shop ||
          (product.shop.is_active !== false && product.shop.verification_status !== 'suspended' && product.shop.verification_status !== 'rejected'),
      )
      .map((product: any) => {
        const onHand = Number(product.quantity ?? 0);
        const reserved = Number(product.reserved_quantity ?? 0);
        const available =
          product.available_quantity !== undefined && product.available_quantity !== null
            ? Number(product.available_quantity)
            : Math.max(0, onHand - reserved);
        const sortedImages = sortProductImages(product.images);
        const primaryImg = sortedImages.find((img) => img.is_primary) || sortedImages[0];
        return {
          ...product,
          images: sortedImages,
          image_url: primaryImg?.image_url ?? product.image_url ?? null,
          primary_image_alt_text: primaryImg?.alt_text ?? null,
          reserved_quantity: reserved,
          available_quantity: available,
          average_rating: Number(product.average_rating ?? 0),
          review_count: Number(product.review_count ?? 0),
          rating: Number(product.average_rating ?? 0),
          numReviews: Number(product.review_count ?? 0),
        };
      });
  },

  async findById(id: string): Promise<any | null> {
    const { data, error } = await supabase
      .from('products')
      .select('*, shop:shops(id, name, location, category, logo_url, average_rating, delivery_rating, service_rating, review_count), images:product_images(id, product_id, media_asset_id, image_url, public_id, alt_text, is_primary, sort_order, width, height, format, bytes, created_at)')
      .eq('id', id)
      .eq('is_deleted', false)
      .maybeSingle();

    if (error) throw new AppError(`Failed to fetch product: ${error.message}`, 500);
    if (!data) return null;
    const sortedImages = sortProductImages((data as any).images);
    const primaryImg = sortedImages.find((img) => img.is_primary) || sortedImages[0];
    return {
      ...data,
      images: sortedImages,
      image_url: primaryImg?.image_url ?? (data as any).image_url ?? null,
      primary_image_alt_text: primaryImg?.alt_text ?? null,
      average_rating: Number((data as any).average_rating ?? 0),
      review_count: Number((data as any).review_count ?? 0),
      rating: Number((data as any).average_rating ?? 0),
      numReviews: Number((data as any).review_count ?? 0),
    };
  },

  async update(id: string, data: UpdateProductInput): Promise<any> {
    const payload = sanitizeProductData(data);
    const { data: updated, error } = await supabase
      .from('products')
      .update(payload)
      .eq('id', id)
      .select();

    if (error) throw new AppError(`Failed to update product: ${error.message}`, 500);
    return updated;
  },

  async softDelete(id: string): Promise<any> {
    const { data: deleted, error } = await supabase
      .from('products')
      .update({ is_deleted: true })
      .eq('id', id)
      .select();

    if (error) throw new AppError(`Failed to delete product: ${error.message}`, 500);
    return deleted;
  },

  async findByOwnerId(ownerId: string): Promise<any[]> {
    const { data, error } = await supabase
      .from('products')
      .select('*, images:product_images(id, product_id, media_asset_id, image_url, public_id, alt_text, is_primary, sort_order, width, height, format, bytes, created_at)')
      .eq('owner_id', ownerId)
      .neq('is_deleted', true)
      .order('created_at', { ascending: false });

    if (error) throw new AppError(`Failed to fetch merchant products: ${error.message}`, 500);
    return (data || []).map((row: any) => ({
      ...row,
      images: sortProductImages(row.images),
    }));
  },

  async findPaginatedForAdmin(params: PaginationParams): Promise<PaginatedResult<any>> {
    const { page, limit } = params;
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const { data, error, count } = await supabase
      .from('products')
      .select('*, images:product_images(id, product_id, media_asset_id, image_url, public_id, alt_text, is_primary, sort_order, width, height, format, bytes, created_at)', { count: 'exact' })
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw new AppError(`Failed to fetch admin products: ${error.message}`, 500);

    const totalProducts = count || 0;
    const totalPages = Math.ceil(totalProducts / limit);

    return {
      data: (data || []).map((row: any) => ({
        ...row,
        images: sortProductImages(row.images),
      })),
      pagination: {
        totalProducts,
        totalPages,
        currentPage: page,
        limit,
      },
    };
  },

  async countActive(): Promise<number> {
    const { count, error } = await supabase
      .from('products')
      .select('*', { count: 'exact', head: true })
      .eq('is_deleted', false);

    if (error) throw new AppError(`Failed to count products: ${error.message}`, 500);
    return count || 0;
  },

  async findForModeration(params) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from('products')
      .select('*, shop:shops(id, name, owner_id, verification_status)', { count: 'exact' })
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });

    if (params.moderationStatus && params.moderationStatus !== 'all') {
      const statuses = params.moderationStatus
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (statuses.length === 1) {
        query = query.eq('moderation_status', statuses[0]);
      } else if (statuses.length > 1) {
        query = query.in('moderation_status', statuses);
      }
    }

    if (params.category && params.category !== 'all') {
      query = query.ilike('category', params.category.trim());
    }
    if (params.brand && params.brand !== 'all') {
      query = query.ilike('brand', params.brand.trim());
    }
    if (params.shopId) {
      query = query.eq('shop_id', params.shopId);
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      query = query.or(`name.ilike.%${q}%,brand.ilike.%${q}%,category.ilike.%${q}%,sku.ilike.%${q}%`);
    }

    const { data, error, count } = await query.range(from, to);
    if (error) throw new AppError(`Failed to fetch moderation products: ${error.message}`, 500);

    const total = count || 0;
    return {
      items: data || [],
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async moderateProduct({ productId, actorId, decision, reason, notes }) {
    const existing = await this.findById(productId);
    if (!existing) throw new NotFoundError('Product not found');

    const previousStatus = existing.moderation_status || 'approved';
    const { data: updated, error } = await supabase
      .from('products')
      .update({
        moderation_status: decision,
        moderation_notes: notes ?? reason ?? null,
        moderated_by: actorId,
        moderated_at: new Date().toISOString(),
      })
      .eq('id', productId)
      .select('*, shop:shops(id, name, owner_id)')
      .single();

    if (error) throw new AppError(`Failed to moderate product: ${error.message}`, 500);

    await supabase.from('product_moderation_logs').insert([
      {
        product_id: productId,
        previous_status: previousStatus,
        new_status: decision,
        actor_id: actorId,
        reason: reason ?? null,
        notes: notes ?? null,
      },
    ]);

    return updated;
  },

  async bulkModerateProducts({ productIds, actorId, decision, reason, notes }) {
    const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
    if (uniqueIds.length === 0) return 0;

    const { data: existingRows, error: fetchErr } = await supabase
      .from('products')
      .select('id, moderation_status')
      .in('id', uniqueIds);
    if (fetchErr) throw new AppError(`Failed to load products for bulk moderation: ${fetchErr.message}`, 500);

    const { error } = await supabase
      .from('products')
      .update({
        moderation_status: decision,
        moderation_notes: notes ?? reason ?? null,
        moderated_by: actorId,
        moderated_at: new Date().toISOString(),
      })
      .in('id', uniqueIds);
    if (error) throw new AppError(`Failed to bulk moderate products: ${error.message}`, 500);

    const logRows = (existingRows || []).map((p: any) => ({
      product_id: p.id,
      previous_status: p.moderation_status || 'approved',
      new_status: decision,
      actor_id: actorId,
      reason: reason ?? null,
      notes: notes ?? null,
    }));
    if (logRows.length > 0) {
      await supabase.from('product_moderation_logs').insert(logRows);
    }

    return logRows.length;
  },

  async findModerationLogs(productId: string): Promise<ProductModerationLog[]> {
    const { data, error } = await supabase
      .from('product_moderation_logs')
      .select('*')
      .eq('product_id', productId)
      .order('created_at', { ascending: false });

    if (error) throw new AppError(`Failed to fetch moderation logs: ${error.message}`, 500);
    return (data || []) as ProductModerationLog[];
  },

  async listProductImages(productId: string): Promise<ProductImageRecord[]> {
    const { data, error } = await supabase
      .from('product_images')
      .select('*')
      .eq('product_id', productId)
      .order('is_primary', { ascending: false })
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) throw new AppError(`Failed to fetch product images: ${error.message}`, 500);
    return (data || []) as ProductImageRecord[];
  },

  async replaceProductImages(productId: string, images: UpsertProductImageRow[]): Promise<ProductImageRecord[]> {
    const { error: delErr } = await supabase
      .from('product_images')
      .delete()
      .eq('product_id', productId);

    if (delErr) throw new AppError(`Failed to replace product images: ${delErr.message}`, 500);

    if (images.length === 0) {
      return [];
    }

    const insertPayload = images.map((img, idx) => ({
      product_id: productId,
      media_asset_id: img.media_asset_id ?? null,
      image_url: img.image_url,
      public_id: img.public_id ?? null,
      alt_text: img.alt_text ?? null,
      is_primary: Boolean(img.is_primary),
      sort_order: img.sort_order ?? idx,
      width: img.width ?? null,
      height: img.height ?? null,
      format: img.format ?? null,
      bytes: img.bytes ?? null,
    }));

    const { data, error } = await supabase
      .from('product_images')
      .insert(insertPayload)
      .select();

    if (error) throw new AppError(`Failed to save product images: ${error.message}`, 500);
    return sortProductImages(data);
  },

  async addProductImage(productId: string, image: UpsertProductImageRow): Promise<ProductImageRecord> {
    const { data, error } = await supabase
      .from('product_images')
      .insert([
        {
          product_id: productId,
          media_asset_id: image.media_asset_id ?? null,
          image_url: image.image_url,
          public_id: image.public_id ?? null,
          alt_text: image.alt_text ?? null,
          is_primary: Boolean(image.is_primary),
          sort_order: image.sort_order ?? 0,
          width: image.width ?? null,
          height: image.height ?? null,
          format: image.format ?? null,
          bytes: image.bytes ?? null,
        },
      ])
      .select()
      .single();

    if (error) throw new AppError(`Failed to add product image: ${error.message}`, 500);
    return data as ProductImageRecord;
  },

  async reorderProductImages(productId: string, orderedImageIds: string[]): Promise<ProductImageRecord[]> {
    const updates = orderedImageIds.map((imgId, idx) =>
      supabase
        .from('product_images')
        .update({ sort_order: idx })
        .eq('id', imgId)
        .eq('product_id', productId),
    );
    await Promise.all(updates);
    return this.listProductImages!(productId);
  },

  async updateProductImage(productId: string, imageId: string, patch) {
    const updatePayload: Record<string, unknown> = {};
    if (patch.is_primary !== undefined) updatePayload.is_primary = patch.is_primary;
    if (patch.alt_text !== undefined) updatePayload.alt_text = patch.alt_text;
    if (patch.sort_order !== undefined) updatePayload.sort_order = patch.sort_order;

    const { data, error } = await supabase
      .from('product_images')
      .update(updatePayload)
      .eq('id', imageId)
      .eq('product_id', productId)
      .select()
      .maybeSingle();

    if (error) throw new AppError(`Failed to update product image: ${error.message}`, 500);
    if (!data) throw new NotFoundError('Product image not found');
    return data as ProductImageRecord;
  },

  async deleteProductImage(productId: string, imageId: string): Promise<ProductImageRecord | null> {
    const { data, error } = await supabase
      .from('product_images')
      .delete()
      .eq('id', imageId)
      .eq('product_id', productId)
      .select()
      .maybeSingle();

    if (error) throw new AppError(`Failed to delete product image: ${error.message}`, 500);
    return (data as ProductImageRecord) || null;
  },
});
