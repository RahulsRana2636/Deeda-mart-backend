import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CatalogRepository,
  CreateBrandInput,
  CreateCategoryInput,
  UpdateBrandInput,
  UpdateCategoryInput,
} from '../../application/ports/CatalogRepository.js';
import type { Brand, Category } from '../../domain/entities/CatalogEntities.js';
import { AppError } from '../../../../shared/errors/AppError.js';
import { ConflictError, NotFoundError } from '../../../../shared/errors/DomainErrors.js';

const mapCategory = (
  row: any,
  parentNameMap: Map<string, string>,
  prodCountMap: Map<string, number>,
  shopCountMap: Map<string, number>,
): Category => {
  const lowerName = String(row.name || '').trim().toLowerCase();
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? null,
    parentId: row.parent_id ?? null,
    parentName: row.parent_id ? parentNameMap.get(row.parent_id) ?? null : null,
    icon: row.icon ?? null,
    imageUrl: row.image_url ?? null,
    defaultCommissionRateBps:
      row.default_commission_rate_bps !== null && row.default_commission_rate_bps !== undefined
        ? Number(row.default_commission_rate_bps)
        : null,
    defaultGstRate:
      row.default_gst_rate !== null && row.default_gst_rate !== undefined
        ? Number(row.default_gst_rate)
        : null,
    sortOrder: Number(row.sort_order ?? 0),
    isActive: row.is_active !== false,
    productsCount: prodCountMap.get(row.id) ?? prodCountMap.get(lowerName) ?? 0,
    shopsCount: shopCountMap.get(row.id) ?? shopCountMap.get(lowerName) ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapBrand = (row: any, prodCountMap: Map<string, number>): Brand => {
  const lowerName = String(row.name || '').trim().toLowerCase();
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? null,
    logoUrl: row.logo_url ?? null,
    websiteUrl: row.website_url ?? null,
    isVerified: Boolean(row.is_verified),
    isActive: row.is_active !== false,
    productsCount: prodCountMap.get(row.id) ?? prodCountMap.get(lowerName) ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export const createSupabaseCatalogRepository = (supabase: SupabaseClient): CatalogRepository => ({
  async listCategories(options) {
    let query = supabase
      .from('categories')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });

    if (options?.activeOnly) {
      query = query.eq('is_active', true);
    }
    if (options?.search && options.search.trim()) {
      const q = options.search.trim();
      query = query.or(`name.ilike.%${q}%,slug.ilike.%${q}%`);
    }

    const [{ data, error }, { data: prods }, { data: shops }] = await Promise.all([
      query,
      supabase.from('products').select('category_id, category').eq('is_deleted', false),
      supabase.from('shops').select('category_id, category'),
    ]);

    if (error) throw new AppError(`Failed to list categories: ${error.message}`, 500);

    const rows = data || [];
    const parentNameMap = new Map<string, string>(rows.map((r: any) => [r.id, r.name]));

    const prodCountMap = new Map<string, number>();
    for (const p of prods || []) {
      const key = p.category_id || String(p.category || '').trim().toLowerCase();
      if (key) prodCountMap.set(key, (prodCountMap.get(key) || 0) + 1);
    }

    const shopCountMap = new Map<string, number>();
    for (const s of shops || []) {
      const key = s.category_id || String(s.category || '').trim().toLowerCase();
      if (key) shopCountMap.set(key, (shopCountMap.get(key) || 0) + 1);
    }

    return rows.map((row: any) => mapCategory(row, parentNameMap, prodCountMap, shopCountMap));
  },

  async findCategoryById(id) {
    const { data, error } = await supabase.from('categories').select('*').eq('id', id).maybeSingle();
    if (error) throw new AppError(`Failed to find category: ${error.message}`, 500);
    if (!data) return null;
    return mapCategory(data, new Map(), new Map(), new Map());
  },

  async createCategory(input: CreateCategoryInput & { slug: string }) {
    const { data, error } = await supabase
      .from('categories')
      .insert([
        {
          name: input.name,
          slug: input.slug,
          description: input.description ?? null,
          parent_id: input.parentId ?? null,
          icon: input.icon ?? null,
          image_url: input.imageUrl ?? null,
          default_commission_rate_bps: input.defaultCommissionRateBps ?? null,
          default_gst_rate: input.defaultGstRate ?? null,
          sort_order: input.sortOrder ?? 0,
          is_active: input.isActive !== undefined ? input.isActive : true,
        },
      ])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('A category with this name or slug already exists');
      }
      throw new AppError(`Failed to create category: ${error.message}`, 500);
    }

    return mapCategory(data, new Map(), new Map(), new Map());
  },

  async updateCategory(id: string, input: UpdateCategoryInput) {
    const existing = await this.findCategoryById(id);
    if (!existing) throw new NotFoundError('Category not found');

    const patch: Record<string, any> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.slug !== undefined) patch.slug = input.slug;
    if (input.description !== undefined) patch.description = input.description;
    if (input.parentId !== undefined) patch.parent_id = input.parentId || null;
    if (input.icon !== undefined) patch.icon = input.icon;
    if (input.imageUrl !== undefined) patch.image_url = input.imageUrl;
    if (input.defaultCommissionRateBps !== undefined) {
      patch.default_commission_rate_bps = input.defaultCommissionRateBps;
    }
    if (input.defaultGstRate !== undefined) patch.default_gst_rate = input.defaultGstRate;
    if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;
    if (input.isActive !== undefined) patch.is_active = input.isActive;

    const { data, error } = await supabase
      .from('categories')
      .update(patch)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('A category with this name or slug already exists');
      }
      throw new AppError(`Failed to update category: ${error.message}`, 500);
    }

    // Keep denormalized category names in sync when renamed
    if (input.name && input.name !== existing.name) {
      await Promise.all([
        supabase
          .from('products')
          .update({ category: input.name, category_id: id })
          .or(`category_id.eq.${id},category.ilike.${existing.name}`),
        supabase
          .from('shops')
          .update({ category: input.name, category_id: id })
          .or(`category_id.eq.${id},category.ilike.${existing.name}`),
      ]);
    }

    return mapCategory(data, new Map(), new Map(), new Map());
  },

  async deleteCategory(id: string, reassignCategoryId?: string | null) {
    const existing = await this.findCategoryById(id);
    if (!existing) throw new NotFoundError('Category not found');

    if (reassignCategoryId) {
      const target = await this.findCategoryById(reassignCategoryId);
      if (!target) throw new NotFoundError('Target reassignment category not found');
      await Promise.all([
        supabase
          .from('products')
          .update({ category: target.name, category_id: target.id })
          .or(`category_id.eq.${id},category.ilike.${existing.name}`),
        supabase
          .from('shops')
          .update({ category: target.name, category_id: target.id })
          .or(`category_id.eq.${id},category.ilike.${existing.name}`),
      ]);
    } else {
      const { count } = await supabase
        .from('products')
        .select('*', { count: 'exact', head: true })
        .eq('is_deleted', false)
        .or(`category_id.eq.${id},category.ilike.${existing.name}`);
      if ((count || 0) > 0) {
        throw new ConflictError(
          'Cannot delete category while products are assigned to it. Provide reassignCategoryId or deactivate it instead.',
        );
      }
    }

    const { error } = await supabase.from('categories').delete().eq('id', id);
    if (error) throw new AppError(`Failed to delete category: ${error.message}`, 500);
  },

  async listBrands(options) {
    let query = supabase.from('brands').select('*').order('name', { ascending: true });
    if (options?.activeOnly) query = query.eq('is_active', true);
    if (options?.verifiedOnly) query = query.eq('is_verified', true);
    if (options?.search && options.search.trim()) {
      const q = options.search.trim();
      query = query.or(`name.ilike.%${q}%,slug.ilike.%${q}%`);
    }

    const [{ data, error }, { data: prods }] = await Promise.all([
      query,
      supabase.from('products').select('brand_id, brand').eq('is_deleted', false),
    ]);

    if (error) throw new AppError(`Failed to list brands: ${error.message}`, 500);

    const prodCountMap = new Map<string, number>();
    for (const p of prods || []) {
      const key = p.brand_id || String(p.brand || '').trim().toLowerCase();
      if (key) prodCountMap.set(key, (prodCountMap.get(key) || 0) + 1);
    }

    return (data || []).map((row: any) => mapBrand(row, prodCountMap));
  },

  async findBrandById(id) {
    const { data, error } = await supabase.from('brands').select('*').eq('id', id).maybeSingle();
    if (error) throw new AppError(`Failed to find brand: ${error.message}`, 500);
    if (!data) return null;
    return mapBrand(data, new Map());
  },

  async createBrand(input: CreateBrandInput & { slug: string }) {
    const { data, error } = await supabase
      .from('brands')
      .insert([
        {
          name: input.name,
          slug: input.slug,
          description: input.description ?? null,
          logo_url: input.logoUrl ?? null,
          website_url: input.websiteUrl ?? null,
          is_verified: input.isVerified !== undefined ? input.isVerified : false,
          is_active: input.isActive !== undefined ? input.isActive : true,
        },
      ])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('A brand with this name or slug already exists');
      }
      throw new AppError(`Failed to create brand: ${error.message}`, 500);
    }

    return mapBrand(data, new Map());
  },

  async updateBrand(id: string, input: UpdateBrandInput) {
    const existing = await this.findBrandById(id);
    if (!existing) throw new NotFoundError('Brand not found');

    const patch: Record<string, any> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.slug !== undefined) patch.slug = input.slug;
    if (input.description !== undefined) patch.description = input.description;
    if (input.logoUrl !== undefined) patch.logo_url = input.logoUrl;
    if (input.websiteUrl !== undefined) patch.website_url = input.websiteUrl;
    if (input.isVerified !== undefined) patch.is_verified = input.isVerified;
    if (input.isActive !== undefined) patch.is_active = input.isActive;

    const { data, error } = await supabase
      .from('brands')
      .update(patch)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('A brand with this name or slug already exists');
      }
      throw new AppError(`Failed to update brand: ${error.message}`, 500);
    }

    if (input.name && input.name !== existing.name) {
      await supabase
        .from('products')
        .update({ brand: input.name, brand_id: id })
        .or(`brand_id.eq.${id},brand.ilike.${existing.name}`);
    }

    return mapBrand(data, new Map());
  },

  async deleteBrand(id: string, reassignBrandId?: string | null) {
    const existing = await this.findBrandById(id);
    if (!existing) throw new NotFoundError('Brand not found');

    if (reassignBrandId) {
      const target = await this.findBrandById(reassignBrandId);
      if (!target) throw new NotFoundError('Target reassignment brand not found');
      await supabase
        .from('products')
        .update({ brand: target.name, brand_id: target.id })
        .or(`brand_id.eq.${id},brand.ilike.${existing.name}`);
    } else {
      await supabase
        .from('products')
        .update({ brand_id: null })
        .eq('brand_id', id);
    }

    const { error } = await supabase.from('brands').delete().eq('id', id);
    if (error) throw new AppError(`Failed to delete brand: ${error.message}`, 500);
  },
});
