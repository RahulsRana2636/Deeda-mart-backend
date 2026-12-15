import type { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../../../../shared/errors/AppError.js';
import { ConflictError, NotFoundError } from '../../../../shared/errors/DomainErrors.js';
import type {
  CmsBanner,
  CmsFaq,
  CmsFeaturedCategory,
  CmsFeaturedShop,
  CmsPage,
  CmsPageRevision,
} from '../../domain/entities/CmsEntities.js';
import type {
  CmsRepository,
  CreateBannerRecordInput,
  CreateCmsFaqInput,
  CreateCmsPageInput,
  UpdateBannerRecordInput,
  UpdateCmsFaqInput,
  UpdateCmsPageInput,
  UpsertFeaturedCategoryInput,
  UpsertFeaturedShopInput,
} from '../../application/ports/CmsRepository.js';

const mapBanner = (row: any): CmsBanner => ({
  id: row.id,
  title: row.title,
  subtitle: row.subtitle ?? null,
  badgeText: row.badge_text ?? null,
  placement: row.placement,
  desktopImageUrl: row.desktop_image_url ?? null,
  desktopPublicId: row.desktop_public_id ?? null,
  mobileImageUrl: row.mobile_image_url ?? null,
  mobilePublicId: row.mobile_public_id ?? null,
  imageAltText: row.image_alt_text ?? null,
  ctaLabel: row.cta_label ?? null,
  ctaUrl: row.cta_url ?? null,
  targetType: row.target_type || 'url',
  targetRefId: row.target_ref_id ?? null,
  themeVariant: row.theme_variant || 'indigo',
  textAlignment: row.text_alignment || 'left',
  sortOrder: Number(row.sort_order ?? 0),
  startsAt: row.starts_at,
  expiresAt: row.expires_at ?? null,
  isActive: row.is_active !== false,
  clickCount: Number(row.click_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapFeaturedCategory = (row: any, productsCountMap?: Map<string, number>): CmsFeaturedCategory => {
  const cat = row.category || {};
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryName: cat.name || row.custom_title || 'Category',
    categorySlug: cat.slug || '',
    categoryImageUrl: cat.image_url ?? null,
    customTitle: row.custom_title ?? null,
    subtitle: row.subtitle ?? cat.description ?? null,
    badgeText: row.badge_text ?? null,
    coverImageUrl: row.cover_image_url ?? null,
    coverPublicId: row.cover_public_id ?? null,
    imageAltText: row.image_alt_text ?? cat.image_alt_text ?? null,
    accentColor: row.accent_color ?? 'indigo',
    sortOrder: Number(row.sort_order ?? 0),
    startsAt: row.starts_at,
    expiresAt: row.expires_at ?? null,
    isActive: row.is_active !== false,
    productsCount: productsCountMap ? productsCountMap.get(row.category_id) ?? 0 : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapFeaturedShop = (row: any): CmsFeaturedShop => {
  const s = row.shop || {};
  return {
    id: row.id,
    shopId: row.shop_id,
    shopName: s.name || 'Shop',
    shopLocation: s.location ?? null,
    shopCategory: s.category ?? null,
    shopLogoUrl: s.logo_url ?? null,
    shopBannerUrl: s.banner_url ?? null,
    shopAverageRating: Number(s.average_rating ?? 0),
    shopReviewCount: Number(s.review_count ?? 0),
    shopVerificationStatus: s.verification_status || 'pending',
    shopIsActive: s.is_active !== false,
    headline: row.headline ?? null,
    badgeText: row.badge_text ?? null,
    coverImageUrl: row.cover_image_url ?? null,
    coverPublicId: row.cover_public_id ?? null,
    imageAltText: row.image_alt_text ?? null,
    sortOrder: Number(row.sort_order ?? 0),
    startsAt: row.starts_at,
    expiresAt: row.expires_at ?? null,
    isActive: row.is_active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapPage = (row: any): CmsPage => ({
  id: row.id,
  slug: row.slug,
  title: row.title,
  pageType: row.page_type || 'static',
  summary: row.summary ?? null,
  content: row.content,
  heroImageUrl: row.hero_image_url ?? null,
  heroPublicId: row.hero_public_id ?? null,
  heroAltText: row.hero_alt_text ?? null,
  metaTitle: row.meta_title ?? null,
  metaDescription: row.meta_description ?? null,
  isSystemPage: Boolean(row.is_system_page),
  isPublished: row.is_published !== false,
  version: Number(row.version ?? 1),
  publishedAt: row.published_at ?? null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapPageRevision = (row: any): CmsPageRevision => ({
  id: row.id,
  pageId: row.page_id,
  version: Number(row.version ?? 1),
  title: row.title,
  content: row.content,
  changeNote: row.change_note ?? null,
  editedBy: row.edited_by ?? null,
  createdAt: row.created_at,
});

const mapFaq = (row: any): CmsFaq => ({
  id: row.id,
  category: row.category || 'general',
  question: row.question,
  answer: row.answer,
  sortOrder: Number(row.sort_order ?? 0),
  isFeatured: Boolean(row.is_featured),
  isPublished: row.is_published !== false,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const isWithinSchedule = (row: { is_active?: boolean; starts_at?: string; expires_at?: string | null }, nowMs: number) => {
  if (row.is_active === false) return false;
  if (row.starts_at && Date.parse(row.starts_at) > nowMs) return false;
  if (row.expires_at && Date.parse(row.expires_at) <= nowMs) return false;
  return true;
};

export const createSupabaseCmsRepository = (supabase: SupabaseClient): CmsRepository => ({
  async listBanners(options) {
    let query = supabase
      .from('cms_banners')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (options?.placement && options.placement !== 'all') {
      query = query.eq('placement', options.placement);
    }
    if (options?.activeOnly) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error) throw new AppError(`Failed to fetch CMS banners: ${error.message}`, 500);

    const nowMs = Date.now();
    const rows = options?.activeOnly
      ? (data || []).filter((row: any) => isWithinSchedule(row, nowMs))
      : data || [];
    return rows.map(mapBanner);
  },

  async findBannerById(id) {
    const { data, error } = await supabase.from('cms_banners').select('*').eq('id', id).maybeSingle();
    if (error) throw new AppError(`Failed to find banner: ${error.message}`, 500);
    return data ? mapBanner(data) : null;
  },

  async createBanner(input: CreateBannerRecordInput) {
    const { data, error } = await supabase
      .from('cms_banners')
      .insert([
        {
          title: input.title,
          subtitle: input.subtitle ?? null,
          badge_text: input.badgeText ?? null,
          placement: input.placement || 'homepage_hero',
          desktop_image_url: input.desktopImageUrl ?? null,
          desktop_public_id: input.desktopPublicId ?? null,
          mobile_image_url: input.mobileImageUrl ?? null,
          mobile_public_id: input.mobilePublicId ?? null,
          image_alt_text: input.imageAltText ?? null,
          cta_label: input.ctaLabel ?? null,
          cta_url: input.ctaUrl ?? null,
          target_type: input.targetType || 'url',
          target_ref_id: input.targetRefId ?? null,
          theme_variant: input.themeVariant || 'indigo',
          text_alignment: input.textAlignment || 'left',
          sort_order: input.sortOrder ?? 0,
          starts_at: input.startsAt || new Date().toISOString(),
          expires_at: input.expiresAt ?? null,
          is_active: input.isActive !== undefined ? input.isActive : true,
          created_by: input.actorId ?? null,
          updated_by: input.actorId ?? null,
        },
      ])
      .select()
      .single();

    if (error) throw new AppError(`Failed to create banner: ${error.message}`, 500);
    return mapBanner(data);
  },

  async updateBanner(id: string, input: UpdateBannerRecordInput) {
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = input.title;
    if (input.subtitle !== undefined) patch.subtitle = input.subtitle;
    if (input.badgeText !== undefined) patch.badge_text = input.badgeText;
    if (input.placement !== undefined) patch.placement = input.placement;
    if (input.desktopImageUrl !== undefined) patch.desktop_image_url = input.desktopImageUrl;
    if (input.desktopPublicId !== undefined) patch.desktop_public_id = input.desktopPublicId;
    if (input.mobileImageUrl !== undefined) patch.mobile_image_url = input.mobileImageUrl;
    if (input.mobilePublicId !== undefined) patch.mobile_public_id = input.mobilePublicId;
    if (input.imageAltText !== undefined) patch.image_alt_text = input.imageAltText;
    if (input.ctaLabel !== undefined) patch.cta_label = input.ctaLabel;
    if (input.ctaUrl !== undefined) patch.cta_url = input.ctaUrl;
    if (input.targetType !== undefined) patch.target_type = input.targetType;
    if (input.targetRefId !== undefined) patch.target_ref_id = input.targetRefId;
    if (input.themeVariant !== undefined) patch.theme_variant = input.themeVariant;
    if (input.textAlignment !== undefined) patch.text_alignment = input.textAlignment;
    if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;
    if (input.startsAt !== undefined) patch.starts_at = input.startsAt;
    if (input.expiresAt !== undefined) patch.expires_at = input.expiresAt;
    if (input.isActive !== undefined) patch.is_active = input.isActive;
    if (input.actorId !== undefined) patch.updated_by = input.actorId;

    const { data, error } = await supabase
      .from('cms_banners')
      .update(patch)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) throw new AppError(`Failed to update banner: ${error.message}`, 500);
    if (!data) throw new NotFoundError('Banner not found.');
    return mapBanner(data);
  },

  async reorderBanners(orderedIds) {
    await Promise.all(
      orderedIds.map((id, idx) =>
        supabase.from('cms_banners').update({ sort_order: idx + 1 }).eq('id', id),
      ),
    );
    return this.listBanners({ activeOnly: false });
  },

  async deleteBanner(id) {
    const { error } = await supabase.from('cms_banners').delete().eq('id', id);
    if (error) throw new AppError(`Failed to delete banner: ${error.message}`, 500);
  },

  async incrementBannerClick(id) {
    const existing = await this.findBannerById(id);
    if (!existing) return;
    await supabase
      .from('cms_banners')
      .update({ click_count: existing.clickCount + 1 })
      .eq('id', id);
  },

  async listFeaturedCategories(options) {
    let query = supabase
      .from('cms_featured_categories')
      .select('*, category:categories(id, name, slug, description, image_url, image_alt_text, is_active)')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (options?.activeOnly) {
      query = query.eq('is_active', true);
    }

    const [{ data, error }, { data: prods }] = await Promise.all([
      query,
      supabase
        .from('products')
        .select('category_id')
        .eq('is_deleted', false)
        .eq('moderation_status', 'approved'),
    ]);

    if (error) throw new AppError(`Failed to fetch featured categories: ${error.message}`, 500);

    const countMap = new Map<string, number>();
    for (const p of prods || []) {
      if (p.category_id) {
        countMap.set(p.category_id, (countMap.get(p.category_id) || 0) + 1);
      }
    }

    const nowMs = Date.now();
    const rows = options?.activeOnly
      ? (data || []).filter(
          (row: any) => isWithinSchedule(row, nowMs) && row.category?.is_active !== false,
        )
      : data || [];

    return rows.map((row: any) => mapFeaturedCategory(row, countMap));
  },

  async findFeaturedCategoryById(id) {
    const { data, error } = await supabase
      .from('cms_featured_categories')
      .select('*, category:categories(id, name, slug, description, image_url, image_alt_text, is_active)')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new AppError(`Failed to find featured category: ${error.message}`, 500);
    return data ? mapFeaturedCategory(data) : null;
  },

  async createFeaturedCategory(input: UpsertFeaturedCategoryInput) {
    const { data, error } = await supabase
      .from('cms_featured_categories')
      .insert([
        {
          category_id: input.categoryId,
          custom_title: input.customTitle ?? null,
          subtitle: input.subtitle ?? null,
          badge_text: input.badgeText ?? null,
          cover_image_url: input.coverImageUrl ?? null,
          cover_public_id: input.coverPublicId ?? null,
          image_alt_text: input.imageAltText ?? null,
          accent_color: input.accentColor ?? 'indigo',
          sort_order: input.sortOrder ?? 0,
          starts_at: input.startsAt || new Date().toISOString(),
          expires_at: input.expiresAt ?? null,
          is_active: input.isActive !== undefined ? input.isActive : true,
          created_by: input.actorId ?? null,
          updated_by: input.actorId ?? null,
        },
      ])
      .select('*, category:categories(id, name, slug, description, image_url, image_alt_text, is_active)')
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('This category is already in Featured Categories.');
      }
      throw new AppError(`Failed to create featured category: ${error.message}`, 500);
    }
    return mapFeaturedCategory(data);
  },

  async updateFeaturedCategory(id, input) {
    const patch: Record<string, unknown> = {};
    if (input.categoryId !== undefined) patch.category_id = input.categoryId;
    if (input.customTitle !== undefined) patch.custom_title = input.customTitle;
    if (input.subtitle !== undefined) patch.subtitle = input.subtitle;
    if (input.badgeText !== undefined) patch.badge_text = input.badgeText;
    if (input.coverImageUrl !== undefined) patch.cover_image_url = input.coverImageUrl;
    if (input.coverPublicId !== undefined) patch.cover_public_id = input.coverPublicId;
    if (input.imageAltText !== undefined) patch.image_alt_text = input.imageAltText;
    if (input.accentColor !== undefined) patch.accent_color = input.accentColor;
    if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;
    if (input.startsAt !== undefined) patch.starts_at = input.startsAt;
    if (input.expiresAt !== undefined) patch.expires_at = input.expiresAt;
    if (input.isActive !== undefined) patch.is_active = input.isActive;
    if (input.actorId !== undefined) patch.updated_by = input.actorId;

    const { data, error } = await supabase
      .from('cms_featured_categories')
      .update(patch)
      .eq('id', id)
      .select('*, category:categories(id, name, slug, description, image_url, image_alt_text, is_active)')
      .maybeSingle();

    if (error) throw new AppError(`Failed to update featured category: ${error.message}`, 500);
    if (!data) throw new NotFoundError('Featured category entry not found.');
    return mapFeaturedCategory(data);
  },

  async reorderFeaturedCategories(orderedIds) {
    await Promise.all(
      orderedIds.map((id, idx) =>
        supabase.from('cms_featured_categories').update({ sort_order: idx + 1 }).eq('id', id),
      ),
    );
    return this.listFeaturedCategories({ activeOnly: false });
  },

  async deleteFeaturedCategory(id) {
    const { error } = await supabase.from('cms_featured_categories').delete().eq('id', id);
    if (error) throw new AppError(`Failed to delete featured category: ${error.message}`, 500);
  },

  async listFeaturedShops(options) {
    let query = supabase
      .from('cms_featured_shops')
      .select(
        '*, shop:shops(id, name, location, category, logo_url, banner_url, average_rating, review_count, verification_status, is_active)',
      )
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (options?.activeOnly) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error) throw new AppError(`Failed to fetch featured shops: ${error.message}`, 500);

    const nowMs = Date.now();
    const rows = options?.activeOnly
      ? (data || []).filter(
          (row: any) =>
            isWithinSchedule(row, nowMs) &&
            row.shop?.is_active !== false &&
            row.shop?.verification_status === 'verified',
        )
      : data || [];

    return rows.map(mapFeaturedShop);
  },

  async findFeaturedShopById(id) {
    const { data, error } = await supabase
      .from('cms_featured_shops')
      .select(
        '*, shop:shops(id, name, location, category, logo_url, banner_url, average_rating, review_count, verification_status, is_active)',
      )
      .eq('id', id)
      .maybeSingle();
    if (error) throw new AppError(`Failed to find featured shop: ${error.message}`, 500);
    return data ? mapFeaturedShop(data) : null;
  },

  async createFeaturedShop(input: UpsertFeaturedShopInput) {
    const { data, error } = await supabase
      .from('cms_featured_shops')
      .insert([
        {
          shop_id: input.shopId,
          headline: input.headline ?? null,
          badge_text: input.badgeText ?? null,
          cover_image_url: input.coverImageUrl ?? null,
          cover_public_id: input.coverPublicId ?? null,
          image_alt_text: input.imageAltText ?? null,
          sort_order: input.sortOrder ?? 0,
          starts_at: input.startsAt || new Date().toISOString(),
          expires_at: input.expiresAt ?? null,
          is_active: input.isActive !== undefined ? input.isActive : true,
          created_by: input.actorId ?? null,
          updated_by: input.actorId ?? null,
        },
      ])
      .select(
        '*, shop:shops(id, name, location, category, logo_url, banner_url, average_rating, review_count, verification_status, is_active)',
      )
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('This shop is already in Featured Shops.');
      }
      throw new AppError(`Failed to create featured shop: ${error.message}`, 500);
    }
    return mapFeaturedShop(data);
  },

  async updateFeaturedShop(id, input) {
    const patch: Record<string, unknown> = {};
    if (input.shopId !== undefined) patch.shop_id = input.shopId;
    if (input.headline !== undefined) patch.headline = input.headline;
    if (input.badgeText !== undefined) patch.badge_text = input.badgeText;
    if (input.coverImageUrl !== undefined) patch.cover_image_url = input.coverImageUrl;
    if (input.coverPublicId !== undefined) patch.cover_public_id = input.coverPublicId;
    if (input.imageAltText !== undefined) patch.image_alt_text = input.imageAltText;
    if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;
    if (input.startsAt !== undefined) patch.starts_at = input.startsAt;
    if (input.expiresAt !== undefined) patch.expires_at = input.expiresAt;
    if (input.isActive !== undefined) patch.is_active = input.isActive;
    if (input.actorId !== undefined) patch.updated_by = input.actorId;

    const { data, error } = await supabase
      .from('cms_featured_shops')
      .update(patch)
      .eq('id', id)
      .select(
        '*, shop:shops(id, name, location, category, logo_url, banner_url, average_rating, review_count, verification_status, is_active)',
      )
      .maybeSingle();

    if (error) throw new AppError(`Failed to update featured shop: ${error.message}`, 500);
    if (!data) throw new NotFoundError('Featured shop entry not found.');
    return mapFeaturedShop(data);
  },

  async reorderFeaturedShops(orderedIds) {
    await Promise.all(
      orderedIds.map((id, idx) =>
        supabase.from('cms_featured_shops').update({ sort_order: idx + 1 }).eq('id', id),
      ),
    );
    return this.listFeaturedShops({ activeOnly: false });
  },

  async deleteFeaturedShop(id) {
    const { error } = await supabase.from('cms_featured_shops').delete().eq('id', id);
    if (error) throw new AppError(`Failed to delete featured shop: ${error.message}`, 500);
  },

  async listPages(options) {
    let query = supabase
      .from('cms_pages')
      .select('*')
      .order('is_system_page', { ascending: false })
      .order('title', { ascending: true });

    if (options?.publishedOnly) {
      query = query.eq('is_published', true);
    }
    if (options?.pageType && options.pageType !== 'all') {
      query = query.eq('page_type', options.pageType);
    }

    const { data, error } = await query;
    if (error) throw new AppError(`Failed to list CMS pages: ${error.message}`, 500);
    return (data || []).map(mapPage);
  },

  async findPageBySlug(slug, options) {
    let query = supabase.from('cms_pages').select('*').eq('slug', slug);
    if (options?.publishedOnly) {
      query = query.eq('is_published', true);
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw new AppError(`Failed to load CMS page: ${error.message}`, 500);
    return data ? mapPage(data) : null;
  },

  async findPageById(id) {
    const { data, error } = await supabase.from('cms_pages').select('*').eq('id', id).maybeSingle();
    if (error) throw new AppError(`Failed to find CMS page: ${error.message}`, 500);
    return data ? mapPage(data) : null;
  },

  async listPageRevisions(pageId) {
    const { data, error } = await supabase
      .from('cms_page_revisions')
      .select('*')
      .eq('page_id', pageId)
      .order('version', { ascending: false })
      .limit(20);

    if (error) throw new AppError(`Failed to load page revisions: ${error.message}`, 500);
    return (data || []).map(mapPageRevision);
  },

  async createPage(input: CreateCmsPageInput) {
    const isPublished = input.isPublished !== undefined ? input.isPublished : true;
    const { data, error } = await supabase
      .from('cms_pages')
      .insert([
        {
          slug: input.slug,
          title: input.title,
          page_type: input.pageType || 'static',
          summary: input.summary ?? null,
          content: input.content,
          hero_image_url: input.heroImageUrl ?? null,
          hero_public_id: input.heroPublicId ?? null,
          hero_alt_text: input.heroAltText ?? null,
          meta_title: input.metaTitle ?? null,
          meta_description: input.metaDescription ?? null,
          is_system_page: false,
          is_published: isPublished,
          version: 1,
          published_at: isPublished ? new Date().toISOString() : null,
          created_by: input.actorId ?? null,
          updated_by: input.actorId ?? null,
        },
      ])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('A CMS page with this slug already exists.');
      }
      throw new AppError(`Failed to create CMS page: ${error.message}`, 500);
    }

    await supabase.from('cms_page_revisions').insert([
      {
        page_id: data.id,
        version: 1,
        title: data.title,
        content: data.content,
        change_note: 'Initial creation',
        edited_by: input.actorId ?? null,
      },
    ]);

    return mapPage(data);
  },

  async updatePage(id: string, input: UpdateCmsPageInput) {
    const existing = await this.findPageById(id);
    if (!existing) throw new NotFoundError('CMS page not found.');

    const contentChanged =
      (input.content !== undefined && input.content !== existing.content) ||
      (input.title !== undefined && input.title !== existing.title);
    const nextVersion = contentChanged ? existing.version + 1 : existing.version;

    const patch: Record<string, unknown> = { version: nextVersion };
    if (input.slug !== undefined) patch.slug = input.slug;
    if (input.title !== undefined) patch.title = input.title;
    if (input.pageType !== undefined) patch.page_type = input.pageType;
    if (input.summary !== undefined) patch.summary = input.summary;
    if (input.content !== undefined) patch.content = input.content;
    if (input.heroImageUrl !== undefined) patch.hero_image_url = input.heroImageUrl;
    if (input.heroPublicId !== undefined) patch.hero_public_id = input.heroPublicId;
    if (input.heroAltText !== undefined) patch.hero_alt_text = input.heroAltText;
    if (input.metaTitle !== undefined) patch.meta_title = input.metaTitle;
    if (input.metaDescription !== undefined) patch.meta_description = input.metaDescription;
    if (input.isPublished !== undefined) {
      patch.is_published = input.isPublished;
      if (input.isPublished && !existing.publishedAt) {
        patch.published_at = new Date().toISOString();
      }
    }
    if (input.actorId !== undefined) patch.updated_by = input.actorId;

    const { data, error } = await supabase
      .from('cms_pages')
      .update(patch)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new ConflictError('A CMS page with this slug already exists.');
      }
      throw new AppError(`Failed to update CMS page: ${error.message}`, 500);
    }

    if (contentChanged) {
      await supabase.from('cms_page_revisions').insert([
        {
          page_id: id,
          version: nextVersion,
          title: data.title,
          content: data.content,
          change_note: input.changeNote ?? null,
          edited_by: input.actorId ?? null,
        },
      ]);
    }

    return mapPage(data);
  },

  async deletePage(id) {
    const { error } = await supabase.from('cms_pages').delete().eq('id', id);
    if (error) throw new AppError(`Failed to delete CMS page: ${error.message}`, 500);
  },

  async listFaqs(options) {
    let query = supabase
      .from('cms_faqs')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (options?.publishedOnly) {
      query = query.eq('is_published', true);
    }
    if (options?.featuredOnly) {
      query = query.eq('is_featured', true);
    }
    if (options?.category && options.category !== 'all') {
      query = query.eq('category', options.category);
    }
    if (options?.search && options.search.trim()) {
      const q = options.search.trim();
      query = query.or(`question.ilike.%${q}%,answer.ilike.%${q}%`);
    }

    const { data, error } = await query;
    if (error) throw new AppError(`Failed to list FAQs: ${error.message}`, 500);
    return (data || []).map(mapFaq);
  },

  async findFaqById(id) {
    const { data, error } = await supabase.from('cms_faqs').select('*').eq('id', id).maybeSingle();
    if (error) throw new AppError(`Failed to find FAQ: ${error.message}`, 500);
    return data ? mapFaq(data) : null;
  },

  async createFaq(input: CreateCmsFaqInput) {
    const { data, error } = await supabase
      .from('cms_faqs')
      .insert([
        {
          category: input.category || 'general',
          question: input.question,
          answer: input.answer,
          sort_order: input.sortOrder ?? 0,
          is_featured: Boolean(input.isFeatured),
          is_published: input.isPublished !== undefined ? input.isPublished : true,
          created_by: input.actorId ?? null,
          updated_by: input.actorId ?? null,
        },
      ])
      .select()
      .single();

    if (error) throw new AppError(`Failed to create FAQ: ${error.message}`, 500);
    return mapFaq(data);
  },

  async updateFaq(id: string, input: UpdateCmsFaqInput) {
    const patch: Record<string, unknown> = {};
    if (input.category !== undefined) patch.category = input.category;
    if (input.question !== undefined) patch.question = input.question;
    if (input.answer !== undefined) patch.answer = input.answer;
    if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;
    if (input.isFeatured !== undefined) patch.is_featured = input.isFeatured;
    if (input.isPublished !== undefined) patch.is_published = input.isPublished;
    if (input.actorId !== undefined) patch.updated_by = input.actorId;

    const { data, error } = await supabase
      .from('cms_faqs')
      .update(patch)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) throw new AppError(`Failed to update FAQ: ${error.message}`, 500);
    if (!data) throw new NotFoundError('FAQ not found.');
    return mapFaq(data);
  },

  async reorderFaqs(orderedIds) {
    await Promise.all(
      orderedIds.map((id, idx) =>
        supabase.from('cms_faqs').update({ sort_order: idx + 1 }).eq('id', id),
      ),
    );
    return this.listFaqs({ publishedOnly: false });
  },

  async deleteFaq(id) {
    const { error } = await supabase.from('cms_faqs').delete().eq('id', id);
    if (error) throw new AppError(`Failed to delete FAQ: ${error.message}`, 500);
  },
});
