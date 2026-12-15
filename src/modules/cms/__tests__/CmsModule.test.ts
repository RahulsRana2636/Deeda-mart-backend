import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createMemoryCache } from '../../../infrastructure/cache/MemoryCache.js';
import type {
  CmsBanner,
  CmsFaq,
  CmsFeaturedCategory,
  CmsFeaturedShop,
  CmsPage,
} from '../domain/entities/CmsEntities.js';
import type { CmsRepository } from '../application/ports/CmsRepository.js';
import { createCmsUseCases } from '../application/use-cases/CmsUseCases.js';
import { NotFoundError, ValidationError } from '../../../shared/errors/DomainErrors.js';

function createInMemoryCmsRepo(): {
  repo: CmsRepository;
  banners: CmsBanner[];
  categories: CmsFeaturedCategory[];
  shops: CmsFeaturedShop[];
  pages: CmsPage[];
  faqs: CmsFaq[];
} {
  const banners: CmsBanner[] = [];
  const categories: CmsFeaturedCategory[] = [];
  const shops: CmsFeaturedShop[] = [];
  const pages: CmsPage[] = [
    {
      id: 'page-terms',
      slug: 'terms-and-conditions',
      title: 'Terms & Conditions',
      pageType: 'legal',
      summary: 'Legal terms',
      content: '# Terms\nDefault terms content.',
      heroImageUrl: null,
      heroPublicId: null,
      heroAltText: null,
      metaTitle: null,
      metaDescription: null,
      isSystemPage: true,
      isPublished: true,
      version: 1,
      publishedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];
  const faqs: CmsFaq[] = [];

  const repo: CmsRepository = {
    listBanners: async (opt) =>
      banners.filter((b) => (!opt?.activeOnly || b.isActive) && (!opt?.placement || b.placement === opt.placement)),
    findBannerById: async (id) => banners.find((b) => b.id === id) || null,
    createBanner: async (input) => {
      const b: CmsBanner = {
        id: `ban-${banners.length + 1}`,
        title: input.title,
        subtitle: input.subtitle ?? null,
        badgeText: input.badgeText ?? null,
        placement: input.placement,
        desktopImageUrl: input.desktopImageUrl ?? null,
        desktopPublicId: input.desktopPublicId ?? null,
        mobileImageUrl: input.mobileImageUrl ?? null,
        mobilePublicId: input.mobilePublicId ?? null,
        imageAltText: input.imageAltText ?? null,
        ctaLabel: input.ctaLabel ?? null,
        ctaUrl: input.ctaUrl ?? null,
        targetType: input.targetType || 'url',
        targetRefId: input.targetRefId ?? null,
        themeVariant: input.themeVariant || 'indigo',
        textAlignment: input.textAlignment || 'left',
        sortOrder: input.sortOrder ?? 0,
        startsAt: input.startsAt || new Date().toISOString(),
        expiresAt: input.expiresAt ?? null,
        isActive: input.isActive !== false,
        clickCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      banners.push(b);
      return b;
    },
    updateBanner: async (id, input) => {
      const b = banners.find((x) => x.id === id)!;
      Object.assign(b, input);
      return b;
    },
    reorderBanners: async () => banners,
    deleteBanner: async (id) => {
      const idx = banners.findIndex((b) => b.id === id);
      if (idx >= 0) banners.splice(idx, 1);
    },
    incrementBannerClick: async (id) => {
      const b = banners.find((x) => x.id === id);
      if (b) b.clickCount += 1;
    },

    listFeaturedCategories: async () => categories,
    findFeaturedCategoryById: async (id) => categories.find((c) => c.id === id) || null,
    createFeaturedCategory: async (input) => {
      const c: CmsFeaturedCategory = {
        id: `fc-${categories.length + 1}`,
        categoryId: input.categoryId,
        categoryName: input.customTitle || 'Electronics',
        categorySlug: 'electronics',
        categoryImageUrl: null,
        customTitle: input.customTitle ?? null,
        subtitle: input.subtitle ?? null,
        badgeText: input.badgeText ?? null,
        coverImageUrl: input.coverImageUrl ?? null,
        coverPublicId: input.coverPublicId ?? null,
        imageAltText: input.imageAltText ?? null,
        accentColor: input.accentColor ?? 'indigo',
        sortOrder: input.sortOrder ?? 0,
        startsAt: input.startsAt || new Date().toISOString(),
        expiresAt: input.expiresAt ?? null,
        isActive: input.isActive !== false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      categories.push(c);
      return c;
    },
    updateFeaturedCategory: async (id, input) => {
      const c = categories.find((x) => x.id === id)!;
      Object.assign(c, input);
      return c;
    },
    reorderFeaturedCategories: async () => categories,
    deleteFeaturedCategory: async (id) => {
      const idx = categories.findIndex((c) => c.id === id);
      if (idx >= 0) categories.splice(idx, 1);
    },

    listFeaturedShops: async (opt) =>
      shops.filter(
        (s) =>
          !opt?.activeOnly ||
          (s.isActive && s.shopIsActive && s.shopVerificationStatus === 'verified'),
      ),
    findFeaturedShopById: async (id) => shops.find((s) => s.id === id) || null,
    createFeaturedShop: async (input) => {
      const s: CmsFeaturedShop = {
        id: `fs-${shops.length + 1}`,
        shopId: input.shopId,
        shopName: 'Verified Store',
        shopLocation: 'Mumbai',
        shopCategory: 'Electronics',
        shopLogoUrl: null,
        shopBannerUrl: null,
        shopAverageRating: 4.8,
        shopReviewCount: 24,
        shopVerificationStatus: 'verified',
        shopIsActive: true,
        headline: input.headline ?? null,
        badgeText: input.badgeText ?? null,
        coverImageUrl: input.coverImageUrl ?? null,
        coverPublicId: input.coverPublicId ?? null,
        imageAltText: input.imageAltText ?? null,
        sortOrder: input.sortOrder ?? 0,
        startsAt: input.startsAt || new Date().toISOString(),
        expiresAt: input.expiresAt ?? null,
        isActive: input.isActive !== false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      shops.push(s);
      return s;
    },
    updateFeaturedShop: async (id, input) => {
      const s = shops.find((x) => x.id === id)!;
      Object.assign(s, input);
      return s;
    },
    reorderFeaturedShops: async () => shops,
    deleteFeaturedShop: async (id) => {
      const idx = shops.findIndex((s) => s.id === id);
      if (idx >= 0) shops.splice(idx, 1);
    },

    listPages: async (opt) =>
      pages.filter((p) => (!opt?.publishedOnly || p.isPublished) && (!opt?.pageType || p.pageType === opt.pageType)),
    findPageBySlug: async (slug, opt) =>
      pages.find((p) => p.slug === slug && (!opt?.publishedOnly || p.isPublished)) || null,
    findPageById: async (id) => pages.find((p) => p.id === id) || null,
    listPageRevisions: async () => [],
    createPage: async (input) => {
      const p: CmsPage = {
        id: `page-${pages.length + 1}`,
        slug: input.slug,
        title: input.title,
        pageType: input.pageType,
        summary: input.summary ?? null,
        content: input.content,
        heroImageUrl: input.heroImageUrl ?? null,
        heroPublicId: input.heroPublicId ?? null,
        heroAltText: input.heroAltText ?? null,
        metaTitle: input.metaTitle ?? null,
        metaDescription: input.metaDescription ?? null,
        isSystemPage: false,
        isPublished: input.isPublished !== false,
        version: 1,
        publishedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      pages.push(p);
      return p;
    },
    updatePage: async (id, input) => {
      const p = pages.find((x) => x.id === id)!;
      Object.assign(p, input, { version: p.version + 1 });
      return p;
    },
    deletePage: async (id) => {
      const idx = pages.findIndex((p) => p.id === id);
      if (idx >= 0) pages.splice(idx, 1);
    },

    listFaqs: async (opt) =>
      faqs.filter(
        (f) =>
          (!opt?.publishedOnly || f.isPublished) &&
          (!opt?.featuredOnly || f.isFeatured) &&
          (!opt?.category || opt.category === 'all' || f.category === opt.category),
      ),
    findFaqById: async (id) => faqs.find((f) => f.id === id) || null,
    createFaq: async (input) => {
      const f: CmsFaq = {
        id: `faq-${faqs.length + 1}`,
        category: input.category,
        question: input.question,
        answer: input.answer,
        sortOrder: input.sortOrder ?? 0,
        isFeatured: Boolean(input.isFeatured),
        isPublished: input.isPublished !== false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      faqs.push(f);
      return f;
    },
    updateFaq: async (id, input) => {
      const f = faqs.find((x) => x.id === id)!;
      Object.assign(f, input);
      return f;
    },
    reorderFaqs: async () => faqs,
    deleteFaq: async (id) => {
      const idx = faqs.findIndex((f) => f.id === id);
      if (idx >= 0) faqs.splice(idx, 1);
    },
  };

  return { repo, banners, categories, shops, pages, faqs };
}

describe('Phase 15 CMS Module', () => {
  it('manages homepage/promotional banners, featured items, cache invalidation, and audit logging', async () => {
    const { repo } = createInMemoryCmsRepo();
    const cache = createMemoryCache();
    const auditLogs: string[] = [];

    const cms = createCmsUseCases({
      cmsRepository: repo,
      cache,
      onAudit: async (entry) => {
        auditLogs.push(entry.action);
      },
    });

    await cms.createBanner({
      title: 'Monsoon Mega Sale',
      placement: 'homepage_hero',
      ctaLabel: 'Shop Now',
      ctaUrl: '/deals',
      actorId: 'admin-1',
    });

    await cms.createBanner({
      title: 'Electronics Promo',
      placement: 'promotional_banner',
      ctaUrl: 'https://deedamart.com/deals',
      actorId: 'admin-1',
    });

    await cms.createFeaturedCategory({ categoryId: 'cat-1', customTitle: 'Audio Gear' });
    await cms.createFeaturedShop({ shopId: 'shop-1', headline: 'Top Rated' });
    await cms.createFaq({
      category: 'shipping',
      question: 'How fast is express delivery?',
      answer: 'Express orders ship within 24 hours.',
      isFeatured: true,
    });

    const homepage = await cms.getHomepageContent();
    assert.equal(homepage.heroBanners.length, 1);
    assert.equal(homepage.promotionalBanners.length, 1);
    assert.equal(homepage.featuredCategories.length, 1);
    assert.equal(homepage.featuredShops.length, 1);
    assert.equal(homepage.featuredFaqs.length, 1);
    assert.ok(auditLogs.includes('cms_banner_created'));

    // Creating a new banner invalidates homepage cache
    await cms.createBanner({
      title: 'Second Hero Slide',
      placement: 'homepage_hero',
      actorId: 'admin-1',
    });
    const refreshed = await cms.getHomepageContent();
    assert.equal(refreshed.heroBanners.length, 2);

    // Rejects unsafe javascript: URLs
    await assert.rejects(
      () =>
        cms.createBanner({
          title: 'Bad Banner',
          placement: 'homepage_hero',
          ctaUrl: 'javascript:alert(1)',
        }),
      (err) => err instanceof ValidationError,
    );
  });

  it('protects system policy pages from slug change or deletion while allowing custom static pages', async () => {
    const { repo } = createInMemoryCmsRepo();
    const cms = createCmsUseCases({ cmsRepository: repo });

    const terms = await cms.getPublicPageBySlug('terms-and-conditions');
    assert.equal(terms.isSystemPage, true);

    await assert.rejects(
      () => cms.deletePage('page-terms', 'admin-1'),
      (err) => err instanceof ValidationError,
    );

    await assert.rejects(
      () => cms.updatePage('page-terms', { slug: 'renamed-terms' }),
      (err) => err instanceof ValidationError,
    );

    const custom = await cms.createPage({
      slug: 'Seller Onboarding Guide',
      title: 'Seller Onboarding Guide',
      pageType: 'static',
      content: '# Guide\nStep 1: Register your shop.',
    });
    assert.equal(custom.slug, 'seller-onboarding-guide');

    await cms.deletePage(custom.id, 'admin-1');
    await assert.rejects(
      () => cms.getPublicPageBySlug('seller-onboarding-guide'),
      (err) => err instanceof NotFoundError,
    );
  });
});
