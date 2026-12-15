import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type CmsBannerPlacement =
  | 'homepage_hero'
  | 'homepage_secondary'
  | 'homepage_strip'
  | 'promotional_banner'
  | 'deals_banner'
  | 'category_banner';

export type CmsBannerTargetType = 'url' | 'category' | 'shop' | 'promotion' | 'deals';
export type CmsBannerTheme = 'indigo' | 'dark' | 'light' | 'amber' | 'emerald' | 'rose';
export type CmsPageType = 'legal' | 'policy' | 'static';
export type CmsFaqCategory =
  | 'general'
  | 'orders'
  | 'shipping'
  | 'returns'
  | 'payments'
  | 'sellers'
  | 'account';

export interface CmsBanner {
  id: string;
  title: string;
  subtitle: string | null;
  badgeText: string | null;
  placement: CmsBannerPlacement;
  desktopImageUrl: string | null;
  desktopPublicId: string | null;
  mobileImageUrl: string | null;
  mobilePublicId: string | null;
  imageAltText: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  targetType: CmsBannerTargetType;
  targetRefId: string | null;
  themeVariant: CmsBannerTheme;
  textAlignment: 'left' | 'center' | 'right';
  sortOrder: number;
  startsAt: string;
  expiresAt: string | null;
  isActive: boolean;
  clickCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CmsFeaturedCategory {
  id: string;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  categoryImageUrl: string | null;
  customTitle: string | null;
  subtitle: string | null;
  badgeText: string | null;
  coverImageUrl: string | null;
  coverPublicId: string | null;
  imageAltText: string | null;
  accentColor: string | null;
  sortOrder: number;
  startsAt: string;
  expiresAt: string | null;
  isActive: boolean;
  productsCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CmsFeaturedShop {
  id: string;
  shopId: string;
  shopName: string;
  shopLocation: string | null;
  shopCategory: string | null;
  shopLogoUrl: string | null;
  shopBannerUrl: string | null;
  shopAverageRating: number;
  shopReviewCount: number;
  shopVerificationStatus: string;
  shopIsActive: boolean;
  headline: string | null;
  badgeText: string | null;
  coverImageUrl: string | null;
  coverPublicId: string | null;
  imageAltText: string | null;
  sortOrder: number;
  startsAt: string;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CmsPage {
  id: string;
  slug: string;
  title: string;
  pageType: CmsPageType;
  summary: string | null;
  content: string;
  heroImageUrl: string | null;
  heroPublicId: string | null;
  heroAltText: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  isSystemPage: boolean;
  isPublished: boolean;
  version: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CmsPageRevision {
  id: string;
  pageId: string;
  version: number;
  title: string;
  content: string;
  changeNote: string | null;
  editedBy: string | null;
  createdAt: string;
}

export interface CmsFaq {
  id: string;
  category: CmsFaqCategory;
  question: string;
  answer: string;
  sortOrder: number;
  isFeatured: boolean;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CmsHomepagePayload {
  heroBanners: CmsBanner[];
  secondaryBanners: CmsBanner[];
  promotionalBanners: CmsBanner[];
  stripBanners: CmsBanner[];
  featuredCategories: CmsFeaturedCategory[];
  featuredShops: CmsFeaturedShop[];
  featuredFaqs: CmsFaq[];
}

export const VALID_BANNER_PLACEMENTS = new Set<CmsBannerPlacement>([
  'homepage_hero',
  'homepage_secondary',
  'homepage_strip',
  'promotional_banner',
  'deals_banner',
  'category_banner',
]);

export const VALID_FAQ_CATEGORIES = new Set<CmsFaqCategory>([
  'general',
  'orders',
  'shipping',
  'returns',
  'payments',
  'sellers',
  'account',
]);

export const slugifyCmsPage = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

export function validateOptionalNavigationUrl(url?: string | null): string | null {
  if (url === undefined || url === null) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('/')) {
    throw new ValidationError('URL must start with https://, http://, or /');
  }
  return trimmed;
}

export function validateScheduleWindow(startsAt?: string | null, expiresAt?: string | null): {
  startsAtIso: string;
  expiresAtIso: string | null;
} {
  const startsAtIso = startsAt ? new Date(startsAt).toISOString() : new Date().toISOString();
  if (Number.isNaN(Date.parse(startsAtIso))) {
    throw new ValidationError('startsAt must be a valid date/time.');
  }
  let expiresAtIso: string | null = null;
  if (expiresAt !== undefined && expiresAt !== null && String(expiresAt).trim() !== '') {
    expiresAtIso = new Date(expiresAt).toISOString();
    if (Number.isNaN(Date.parse(expiresAtIso))) {
      throw new ValidationError('expiresAt must be a valid date/time.');
    }
    if (Date.parse(expiresAtIso) <= Date.parse(startsAtIso)) {
      throw new ValidationError('expiresAt must be later than startsAt.');
    }
  }
  return { startsAtIso, expiresAtIso };
}

export function validateCmsBannerInput(input: {
  title?: string;
  placement?: string;
  ctaUrl?: string | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  isCreate?: boolean;
}) {
  if (input.isCreate && (!input.title || input.title.trim().length < 2)) {
    throw new ValidationError('Banner title must be at least 2 characters.');
  }
  if (input.title !== undefined && input.title.trim().length < 2) {
    throw new ValidationError('Banner title must be at least 2 characters.');
  }
  if (
    input.placement !== undefined &&
    !VALID_BANNER_PLACEMENTS.has(input.placement as CmsBannerPlacement)
  ) {
    throw new ValidationError('Invalid banner placement.');
  }
  const ctaUrl = input.ctaUrl !== undefined ? validateOptionalNavigationUrl(input.ctaUrl) : undefined;
  const window =
    input.startsAt !== undefined || input.expiresAt !== undefined
      ? validateScheduleWindow(input.startsAt, input.expiresAt)
      : undefined;

  return { ctaUrl, window };
}

export function validateCmsPageInput(input: {
  title?: string;
  slug?: string;
  pageType?: string;
  content?: string;
  isCreate?: boolean;
}): { normalizedSlug?: string } {
  if (input.isCreate && (!input.title || input.title.trim().length < 2)) {
    throw new ValidationError('Page title must be at least 2 characters.');
  }
  if (input.title !== undefined && input.title.trim().length < 2) {
    throw new ValidationError('Page title must be at least 2 characters.');
  }
  if (input.isCreate && (!input.content || input.content.trim().length < 5)) {
    throw new ValidationError('Page content cannot be empty.');
  }
  if (input.content !== undefined && input.content.trim().length < 5) {
    throw new ValidationError('Page content cannot be empty.');
  }
  if (input.pageType !== undefined && !['legal', 'policy', 'static'].includes(input.pageType)) {
    throw new ValidationError('pageType must be legal, policy, or static.');
  }

  let normalizedSlug: string | undefined;
  if (input.slug !== undefined || (input.isCreate && input.title)) {
    const raw = input.slug?.trim() || (input.title ? slugifyCmsPage(input.title) : '');
    normalizedSlug = slugifyCmsPage(raw);
    if (!normalizedSlug || normalizedSlug.length < 2) {
      throw new ValidationError('Page slug must be at least 2 URL-safe characters.');
    }
  }
  return { normalizedSlug };
}

export function validateCmsFaqInput(input: {
  category?: string;
  question?: string;
  answer?: string;
  isCreate?: boolean;
}) {
  if (input.category !== undefined && !VALID_FAQ_CATEGORIES.has(input.category as CmsFaqCategory)) {
    throw new ValidationError('Invalid FAQ category.');
  }
  if (input.isCreate && (!input.question || input.question.trim().length < 5)) {
    throw new ValidationError('FAQ question must be at least 5 characters.');
  }
  if (input.question !== undefined && input.question.trim().length < 5) {
    throw new ValidationError('FAQ question must be at least 5 characters.');
  }
  if (input.isCreate && (!input.answer || input.answer.trim().length < 5)) {
    throw new ValidationError('FAQ answer must be at least 5 characters.');
  }
  if (input.answer !== undefined && input.answer.trim().length < 5) {
    throw new ValidationError('FAQ answer must be at least 5 characters.');
  }
}
