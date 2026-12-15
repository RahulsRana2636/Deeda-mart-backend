import type { ICacheService } from '../../../../infrastructure/cache/MemoryCache.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import {
  cleanupReplacedCloudinaryImage,
  resolveEntityImageAsset,
} from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { sanitizeAltText } from '../../../media/domain/entities/MediaAsset.js';
import {
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import {
  slugifyCmsPage,
  validateCmsBannerInput,
  validateCmsFaqInput,
  validateCmsPageInput,
  validateScheduleWindow,
  type CmsBanner,
  type CmsFaq,
  type CmsFeaturedCategory,
  type CmsFeaturedShop,
  type CmsHomepagePayload,
  type CmsPage,
  type CmsPageRevision,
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
} from '../ports/CmsRepository.js';

const HOMEPAGE_CACHE_KEY = 'cms:homepage';
const HOMEPAGE_CACHE_TTL_SECONDS = 60;

export interface CmsUseCasesDependencies {
  cmsRepository: CmsRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  cloudinaryCloudName?: string;
  cache?: ICacheService;
  onAudit?: (entry: {
    actorId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    previousState?: Record<string, unknown> | null;
    newState?: Record<string, unknown> | null;
  }) => Promise<void>;
}

export interface CmsUseCases {
  // Public storefront
  getHomepageContent(): Promise<CmsHomepagePayload>;
  listPublicBanners(placement?: string): Promise<CmsBanner[]>;
  trackBannerClick(id: string): Promise<void>;
  listPublicFeaturedCategories(): Promise<CmsFeaturedCategory[]>;
  listPublicFeaturedShops(): Promise<CmsFeaturedShop[]>;
  listPublicPages(pageType?: string): Promise<CmsPage[]>;
  getPublicPageBySlug(slug: string): Promise<CmsPage>;
  listPublicFaqs(options?: { category?: string; search?: string }): Promise<CmsFaq[]>;

  // Admin management
  listAdminBanners(placement?: string): Promise<CmsBanner[]>;
  createBanner(input: CreateBannerRecordInput): Promise<CmsBanner>;
  updateBanner(id: string, input: UpdateBannerRecordInput): Promise<CmsBanner>;
  reorderBanners(orderedIds: string[], actorId?: string | null): Promise<CmsBanner[]>;
  deleteBanner(id: string, actorId?: string | null): Promise<void>;

  listAdminFeaturedCategories(): Promise<CmsFeaturedCategory[]>;
  createFeaturedCategory(input: UpsertFeaturedCategoryInput): Promise<CmsFeaturedCategory>;
  updateFeaturedCategory(id: string, input: Partial<UpsertFeaturedCategoryInput>): Promise<CmsFeaturedCategory>;
  reorderFeaturedCategories(orderedIds: string[], actorId?: string | null): Promise<CmsFeaturedCategory[]>;
  deleteFeaturedCategory(id: string, actorId?: string | null): Promise<void>;

  listAdminFeaturedShops(): Promise<CmsFeaturedShop[]>;
  createFeaturedShop(input: UpsertFeaturedShopInput): Promise<CmsFeaturedShop>;
  updateFeaturedShop(id: string, input: Partial<UpsertFeaturedShopInput>): Promise<CmsFeaturedShop>;
  reorderFeaturedShops(orderedIds: string[], actorId?: string | null): Promise<CmsFeaturedShop[]>;
  deleteFeaturedShop(id: string, actorId?: string | null): Promise<void>;

  listAdminPages(pageType?: string): Promise<CmsPage[]>;
  getPageRevisions(pageId: string): Promise<CmsPageRevision[]>;
  createPage(input: CreateCmsPageInput): Promise<CmsPage>;
  updatePage(id: string, input: UpdateCmsPageInput): Promise<CmsPage>;
  deletePage(id: string, actorId?: string | null): Promise<void>;

  listAdminFaqs(options?: { category?: string; search?: string }): Promise<CmsFaq[]>;
  createFaq(input: CreateCmsFaqInput): Promise<CmsFaq>;
  updateFaq(id: string, input: UpdateCmsFaqInput): Promise<CmsFaq>;
  reorderFaqs(orderedIds: string[], actorId?: string | null): Promise<CmsFaq[]>;
  deleteFaq(id: string, actorId?: string | null): Promise<void>;
}

export const createCmsUseCases = ({
  cmsRepository,
  mediaStorage,
  mediaUseCases,
  cloudinaryCloudName,
  cache,
  onAudit,
}: CmsUseCasesDependencies): CmsUseCases => {
  const invalidateHomepageCache = async () => {
    await cache?.delete(HOMEPAGE_CACHE_KEY).catch(() => {});
  };

  const resolveCmsImage = async (params: {
    value: string | null | undefined;
    folder: string;
    prefix: string;
    entityType: 'cms_banner' | 'cms_page' | 'category' | 'shop';
    entityId?: string | null;
    slot: string;
    altText?: string | null;
    actorId?: string | null;
  }) => {
    if (params.value === undefined) return undefined;
    if (params.value === null || params.value.trim() === '') {
      return { url: null as string | null, publicId: null as string | null };
    }
    const resolved = await resolveEntityImageAsset({
      value: params.value,
      folder: params.folder,
      publicIdPrefix: params.prefix,
      mediaStorage,
    });
    if (resolved.url && mediaUseCases) {
      await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolved.url,
        publicId: resolved.uploaded?.publicId ?? resolved.publicId ?? null,
        assetId: resolved.uploaded?.assetId ?? null,
        provider: resolved.uploaded?.provider,
        folder: params.folder,
        format: resolved.uploaded?.format ?? null,
        width: resolved.uploaded?.width ?? null,
        height: resolved.uploaded?.height ?? null,
        bytes: resolved.uploaded?.bytes ?? null,
        altText: params.altText ?? null,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        slot: params.slot,
        uploadedBy: params.actorId ?? null,
      });
    }
    return {
      url: resolved.url ?? null,
      publicId: resolved.uploaded?.publicId ?? resolved.publicId ?? null,
    };
  };

  return {
    async getHomepageContent() {
      const cached = await cache?.get<CmsHomepagePayload>(HOMEPAGE_CACHE_KEY);
      if (cached) return cached;

      const [banners, featuredCategories, featuredShops, featuredFaqs] = await Promise.all([
        cmsRepository.listBanners({ activeOnly: true }),
        cmsRepository.listFeaturedCategories({ activeOnly: true }),
        cmsRepository.listFeaturedShops({ activeOnly: true }),
        cmsRepository.listFaqs({ publishedOnly: true, featuredOnly: true }),
      ]);

      const payload: CmsHomepagePayload = {
        heroBanners: banners.filter((b) => b.placement === 'homepage_hero'),
        secondaryBanners: banners.filter((b) => b.placement === 'homepage_secondary'),
        promotionalBanners: banners.filter((b) =>
          b.placement === 'promotional_banner' || b.placement === 'deals_banner',
        ),
        stripBanners: banners.filter((b) => b.placement === 'homepage_strip'),
        featuredCategories,
        featuredShops,
        featuredFaqs,
      };

      await cache?.set(HOMEPAGE_CACHE_KEY, payload, HOMEPAGE_CACHE_TTL_SECONDS);
      return payload;
    },

    async listPublicBanners(placement) {
      return cmsRepository.listBanners({ placement, activeOnly: true });
    },

    async trackBannerClick(id) {
      if (!id) return;
      await cmsRepository.incrementBannerClick(id).catch(() => {});
    },

    async listPublicFeaturedCategories() {
      return cmsRepository.listFeaturedCategories({ activeOnly: true });
    },

    async listPublicFeaturedShops() {
      return cmsRepository.listFeaturedShops({ activeOnly: true });
    },

    async listPublicPages(pageType) {
      return cmsRepository.listPages({ publishedOnly: true, pageType });
    },

    async getPublicPageBySlug(slug) {
      const clean = slugifyCmsPage(slug || '');
      const page = await cmsRepository.findPageBySlug(clean, { publishedOnly: true });
      if (!page) {
        throw new NotFoundError('Page not found.');
      }
      return page;
    },

    async listPublicFaqs(options) {
      return cmsRepository.listFaqs({
        publishedOnly: true,
        category: options?.category,
        search: options?.search,
      });
    },

    async listAdminBanners(placement) {
      return cmsRepository.listBanners({ placement, activeOnly: false });
    },

    async createBanner(input) {
      const { ctaUrl, window } = validateCmsBannerInput({
        title: input.title,
        placement: input.placement,
        ctaUrl: input.ctaUrl,
        startsAt: input.startsAt,
        expiresAt: input.expiresAt,
        isCreate: true,
      });

      const altText = sanitizeAltText(input.imageAltText) ?? input.title.trim();
      const [desktop, mobile] = await Promise.all([
        resolveCmsImage({
          value: input.desktopImageUrl,
          folder: 'cms/banners',
          prefix: 'banner_d',
          entityType: 'cms_banner',
          slot: 'hero_desktop',
          altText,
          actorId: input.actorId,
        }),
        resolveCmsImage({
          value: input.mobileImageUrl,
          folder: 'cms/banners',
          prefix: 'banner_m',
          entityType: 'cms_banner',
          slot: 'hero_mobile',
          altText,
          actorId: input.actorId,
        }),
      ]);

      const created = await cmsRepository.createBanner({
        ...input,
        title: input.title.trim(),
        imageAltText: altText,
        ...(ctaUrl !== undefined ? { ctaUrl } : {}),
        ...(window ? { startsAt: window.startsAtIso, expiresAt: window.expiresAtIso } : {}),
        ...(desktop !== undefined ? { desktopImageUrl: desktop.url, desktopPublicId: desktop.publicId } : {}),
        ...(mobile !== undefined ? { mobileImageUrl: mobile.url, mobilePublicId: mobile.publicId } : {}),
      });

      await invalidateHomepageCache();
      await onAudit?.({
        actorId: input.actorId,
        action: 'cms_banner_created',
        entityType: 'cms_banner',
        entityId: created.id,
        newState: { title: created.title, placement: created.placement },
      });
      return created;
    },

    async updateBanner(id, input) {
      const existing = await cmsRepository.findBannerById(id);
      if (!existing) throw new NotFoundError('Banner not found.');

      const { ctaUrl, window } = validateCmsBannerInput({
        title: input.title,
        placement: input.placement,
        ctaUrl: input.ctaUrl,
        startsAt: input.startsAt !== undefined ? input.startsAt : existing.startsAt,
        expiresAt: input.expiresAt !== undefined ? input.expiresAt : existing.expiresAt,
      });

      const altText =
        input.imageAltText !== undefined ? sanitizeAltText(input.imageAltText) : existing.imageAltText;

      const [desktop, mobile] = await Promise.all([
        resolveCmsImage({
          value: input.desktopImageUrl,
          folder: 'cms/banners',
          prefix: `banner_d_${id.slice(0, 8)}`,
          entityType: 'cms_banner',
          entityId: id,
          slot: 'hero_desktop',
          altText,
          actorId: input.actorId,
        }),
        resolveCmsImage({
          value: input.mobileImageUrl,
          folder: 'cms/banners',
          prefix: `banner_m_${id.slice(0, 8)}`,
          entityType: 'cms_banner',
          entityId: id,
          slot: 'hero_mobile',
          altText,
          actorId: input.actorId,
        }),
      ]);

      const updated = await cmsRepository.updateBanner(id, {
        ...input,
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.imageAltText !== undefined ? { imageAltText: altText } : {}),
        ...(ctaUrl !== undefined ? { ctaUrl } : {}),
        ...(window ? { startsAt: window.startsAtIso, expiresAt: window.expiresAtIso } : {}),
        ...(desktop !== undefined ? { desktopImageUrl: desktop.url, desktopPublicId: desktop.publicId } : {}),
        ...(mobile !== undefined ? { mobileImageUrl: mobile.url, mobilePublicId: mobile.publicId } : {}),
      });

      if (desktop !== undefined && existing.desktopImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.desktopImageUrl,
          nextUrl: desktop.url || '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }
      if (mobile !== undefined && existing.mobileImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.mobileImageUrl,
          nextUrl: mobile.url || '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }

      await invalidateHomepageCache();
      await onAudit?.({
        actorId: input.actorId,
        action: 'cms_banner_updated',
        entityType: 'cms_banner',
        entityId: id,
        previousState: { title: existing.title, isActive: existing.isActive },
        newState: { title: updated.title, isActive: updated.isActive },
      });
      return updated;
    },

    async reorderBanners(orderedIds, actorId) {
      if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
        throw new ValidationError('orderedIds must be a non-empty array.');
      }
      const res = await cmsRepository.reorderBanners(orderedIds);
      await invalidateHomepageCache();
      await onAudit?.({ actorId, action: 'cms_banners_reordered', entityType: 'cms_banner', newState: { orderedIds } });
      return res;
    },

    async deleteBanner(id, actorId) {
      const existing = await cmsRepository.findBannerById(id);
      if (!existing) throw new NotFoundError('Banner not found.');
      await cmsRepository.deleteBanner(id);
      if (existing.desktopImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.desktopImageUrl,
          nextUrl: '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }
      if (existing.mobileImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.mobileImageUrl,
          nextUrl: '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }
      await invalidateHomepageCache();
      await onAudit?.({
        actorId,
        action: 'cms_banner_deleted',
        entityType: 'cms_banner',
        entityId: id,
        previousState: { title: existing.title },
      });
    },

    async listAdminFeaturedCategories() {
      return cmsRepository.listFeaturedCategories({ activeOnly: false });
    },

    async createFeaturedCategory(input) {
      if (!input.categoryId) throw new ValidationError('categoryId is required.');
      const window =
        input.startsAt !== undefined || input.expiresAt !== undefined
          ? validateScheduleWindow(input.startsAt, input.expiresAt)
          : undefined;
      const altText = sanitizeAltText(input.imageAltText);
      const cover = await resolveCmsImage({
        value: input.coverImageUrl,
        folder: 'cms/categories',
        prefix: 'feat_cat',
        entityType: 'category',
        entityId: input.categoryId,
        slot: 'featured_cover',
        altText,
        actorId: input.actorId,
      });

      const created = await cmsRepository.createFeaturedCategory({
        ...input,
        ...(altText !== undefined ? { imageAltText: altText } : {}),
        ...(window ? { startsAt: window.startsAtIso, expiresAt: window.expiresAtIso } : {}),
        ...(cover !== undefined ? { coverImageUrl: cover.url, coverPublicId: cover.publicId } : {}),
      });
      await invalidateHomepageCache();
      return created;
    },

    async updateFeaturedCategory(id, input) {
      const existing = await cmsRepository.findFeaturedCategoryById(id);
      if (!existing) throw new NotFoundError('Featured category entry not found.');

      const window =
        input.startsAt !== undefined || input.expiresAt !== undefined
          ? validateScheduleWindow(
              input.startsAt !== undefined ? input.startsAt : existing.startsAt,
              input.expiresAt !== undefined ? input.expiresAt : existing.expiresAt,
            )
          : undefined;
      const altText =
        input.imageAltText !== undefined ? sanitizeAltText(input.imageAltText) : existing.imageAltText;
      const cover = await resolveCmsImage({
        value: input.coverImageUrl,
        folder: 'cms/categories',
        prefix: `feat_cat_${id.slice(0, 8)}`,
        entityType: 'category',
        entityId: existing.categoryId,
        slot: 'featured_cover',
        altText,
        actorId: input.actorId,
      });

      const updated = await cmsRepository.updateFeaturedCategory(id, {
        ...input,
        ...(input.imageAltText !== undefined ? { imageAltText: altText } : {}),
        ...(window ? { startsAt: window.startsAtIso, expiresAt: window.expiresAtIso } : {}),
        ...(cover !== undefined ? { coverImageUrl: cover.url, coverPublicId: cover.publicId } : {}),
      });

      if (cover !== undefined && existing.coverImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.coverImageUrl,
          nextUrl: cover.url || '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }
      await invalidateHomepageCache();
      return updated;
    },

    async reorderFeaturedCategories(orderedIds) {
      if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
        throw new ValidationError('orderedIds must be a non-empty array.');
      }
      const res = await cmsRepository.reorderFeaturedCategories(orderedIds);
      await invalidateHomepageCache();
      return res;
    },

    async deleteFeaturedCategory(id) {
      const existing = await cmsRepository.findFeaturedCategoryById(id);
      if (!existing) throw new NotFoundError('Featured category entry not found.');
      await cmsRepository.deleteFeaturedCategory(id);
      await invalidateHomepageCache();
    },

    async listAdminFeaturedShops() {
      return cmsRepository.listFeaturedShops({ activeOnly: false });
    },

    async createFeaturedShop(input) {
      if (!input.shopId) throw new ValidationError('shopId is required.');
      const window =
        input.startsAt !== undefined || input.expiresAt !== undefined
          ? validateScheduleWindow(input.startsAt, input.expiresAt)
          : undefined;
      const altText = sanitizeAltText(input.imageAltText);
      const cover = await resolveCmsImage({
        value: input.coverImageUrl,
        folder: 'cms/shops',
        prefix: 'feat_shop',
        entityType: 'shop',
        entityId: input.shopId,
        slot: 'featured_cover',
        altText,
        actorId: input.actorId,
      });

      const created = await cmsRepository.createFeaturedShop({
        ...input,
        ...(altText !== undefined ? { imageAltText: altText } : {}),
        ...(window ? { startsAt: window.startsAtIso, expiresAt: window.expiresAtIso } : {}),
        ...(cover !== undefined ? { coverImageUrl: cover.url, coverPublicId: cover.publicId } : {}),
      });
      await invalidateHomepageCache();
      return created;
    },

    async updateFeaturedShop(id, input) {
      const existing = await cmsRepository.findFeaturedShopById(id);
      if (!existing) throw new NotFoundError('Featured shop entry not found.');

      const window =
        input.startsAt !== undefined || input.expiresAt !== undefined
          ? validateScheduleWindow(
              input.startsAt !== undefined ? input.startsAt : existing.startsAt,
              input.expiresAt !== undefined ? input.expiresAt : existing.expiresAt,
            )
          : undefined;
      const altText =
        input.imageAltText !== undefined ? sanitizeAltText(input.imageAltText) : existing.imageAltText;
      const cover = await resolveCmsImage({
        value: input.coverImageUrl,
        folder: 'cms/shops',
        prefix: `feat_shop_${id.slice(0, 8)}`,
        entityType: 'shop',
        entityId: existing.shopId,
        slot: 'featured_cover',
        altText,
        actorId: input.actorId,
      });

      const updated = await cmsRepository.updateFeaturedShop(id, {
        ...input,
        ...(input.imageAltText !== undefined ? { imageAltText: altText } : {}),
        ...(window ? { startsAt: window.startsAtIso, expiresAt: window.expiresAtIso } : {}),
        ...(cover !== undefined ? { coverImageUrl: cover.url, coverPublicId: cover.publicId } : {}),
      });

      if (cover !== undefined && existing.coverImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.coverImageUrl,
          nextUrl: cover.url || '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }
      await invalidateHomepageCache();
      return updated;
    },

    async reorderFeaturedShops(orderedIds) {
      if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
        throw new ValidationError('orderedIds must be a non-empty array.');
      }
      const res = await cmsRepository.reorderFeaturedShops(orderedIds);
      await invalidateHomepageCache();
      return res;
    },

    async deleteFeaturedShop(id) {
      const existing = await cmsRepository.findFeaturedShopById(id);
      if (!existing) throw new NotFoundError('Featured shop entry not found.');
      await cmsRepository.deleteFeaturedShop(id);
      await invalidateHomepageCache();
    },

    async listAdminPages(pageType) {
      return cmsRepository.listPages({ publishedOnly: false, pageType });
    },

    async getPageRevisions(pageId) {
      const existing = await cmsRepository.findPageById(pageId);
      if (!existing) throw new NotFoundError('CMS page not found.');
      return cmsRepository.listPageRevisions(pageId);
    },

    async createPage(input) {
      const { normalizedSlug } = validateCmsPageInput({
        title: input.title,
        slug: input.slug,
        pageType: input.pageType,
        content: input.content,
        isCreate: true,
      });

      const heroAlt = sanitizeAltText(input.heroAltText) ?? input.title.trim();
      const hero = await resolveCmsImage({
        value: input.heroImageUrl,
        folder: 'cms/pages',
        prefix: 'page_hero',
        entityType: 'cms_page',
        slot: 'page_hero',
        altText: heroAlt,
        actorId: input.actorId,
      });

      const created = await cmsRepository.createPage({
        ...input,
        title: input.title.trim(),
        slug: normalizedSlug || slugifyCmsPage(input.title),
        heroAltText: heroAlt,
        ...(hero !== undefined ? { heroImageUrl: hero.url, heroPublicId: hero.publicId } : {}),
      });

      await onAudit?.({
        actorId: input.actorId,
        action: 'cms_page_created',
        entityType: 'cms_page',
        entityId: created.id,
        newState: { slug: created.slug, title: created.title },
      });
      return created;
    },

    async updatePage(id, input) {
      const existing = await cmsRepository.findPageById(id);
      if (!existing) throw new NotFoundError('CMS page not found.');

      if (existing.isSystemPage && input.slug && slugifyCmsPage(input.slug) !== existing.slug) {
        throw new ValidationError(`System page slug "${existing.slug}" cannot be changed.`);
      }

      const { normalizedSlug } = validateCmsPageInput({
        title: input.title,
        slug: input.slug,
        pageType: input.pageType,
        content: input.content,
      });

      const heroAlt =
        input.heroAltText !== undefined ? sanitizeAltText(input.heroAltText) : existing.heroAltText;
      const hero = await resolveCmsImage({
        value: input.heroImageUrl,
        folder: 'cms/pages',
        prefix: `page_hero_${id.slice(0, 8)}`,
        entityType: 'cms_page',
        entityId: id,
        slot: 'page_hero',
        altText: heroAlt,
        actorId: input.actorId,
      });

      const updated = await cmsRepository.updatePage(id, {
        ...input,
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(normalizedSlug !== undefined ? { slug: normalizedSlug } : {}),
        ...(input.heroAltText !== undefined ? { heroAltText: heroAlt } : {}),
        ...(hero !== undefined ? { heroImageUrl: hero.url, heroPublicId: hero.publicId } : {}),
      });

      if (hero !== undefined && existing.heroImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.heroImageUrl,
          nextUrl: hero.url || '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }

      await onAudit?.({
        actorId: input.actorId,
        action: 'cms_page_updated',
        entityType: 'cms_page',
        entityId: id,
        previousState: { version: existing.version, isPublished: existing.isPublished },
        newState: { version: updated.version, isPublished: updated.isPublished },
      });
      return updated;
    },

    async deletePage(id, actorId) {
      const existing = await cmsRepository.findPageById(id);
      if (!existing) throw new NotFoundError('CMS page not found.');
      if (existing.isSystemPage) {
        throw new ValidationError(
          `System policy page "${existing.slug}" cannot be deleted. You can edit or unpublish it instead.`,
        );
      }
      await cmsRepository.deletePage(id);
      if (existing.heroImageUrl) {
        await cleanupReplacedCloudinaryImage({
          previousUrl: existing.heroImageUrl,
          nextUrl: '',
          cloudName: cloudinaryCloudName,
          mediaStorage,
        });
      }
      await onAudit?.({
        actorId,
        action: 'cms_page_deleted',
        entityType: 'cms_page',
        entityId: id,
        previousState: { slug: existing.slug },
      });
    },

    async listAdminFaqs(options) {
      return cmsRepository.listFaqs({
        publishedOnly: false,
        category: options?.category,
        search: options?.search,
      });
    },

    async createFaq(input) {
      validateCmsFaqInput({
        category: input.category,
        question: input.question,
        answer: input.answer,
        isCreate: true,
      });
      const created = await cmsRepository.createFaq({
        ...input,
        question: input.question.trim(),
        answer: input.answer.trim(),
      });
      await invalidateHomepageCache();
      return created;
    },

    async updateFaq(id, input) {
      const existing = await cmsRepository.findFaqById(id);
      if (!existing) throw new NotFoundError('FAQ not found.');
      validateCmsFaqInput({
        category: input.category,
        question: input.question,
        answer: input.answer,
      });
      const updated = await cmsRepository.updateFaq(id, {
        ...input,
        ...(input.question !== undefined ? { question: input.question.trim() } : {}),
        ...(input.answer !== undefined ? { answer: input.answer.trim() } : {}),
      });
      await invalidateHomepageCache();
      return updated;
    },

    async reorderFaqs(orderedIds) {
      if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
        throw new ValidationError('orderedIds must be a non-empty array.');
      }
      const res = await cmsRepository.reorderFaqs(orderedIds);
      await invalidateHomepageCache();
      return res;
    },

    async deleteFaq(id) {
      const existing = await cmsRepository.findFaqById(id);
      if (!existing) throw new NotFoundError('FAQ not found.');
      await cmsRepository.deleteFaq(id);
      await invalidateHomepageCache();
    },
  };
};
