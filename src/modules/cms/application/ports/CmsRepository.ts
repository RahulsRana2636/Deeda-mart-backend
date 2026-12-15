import type {
  CmsBanner,
  CmsBannerPlacement,
  CmsBannerTargetType,
  CmsBannerTheme,
  CmsFaq,
  CmsFaqCategory,
  CmsFeaturedCategory,
  CmsFeaturedShop,
  CmsPage,
  CmsPageRevision,
  CmsPageType,
} from '../../domain/entities/CmsEntities.js';

export interface CreateBannerRecordInput {
  title: string;
  subtitle?: string | null;
  badgeText?: string | null;
  placement: CmsBannerPlacement;
  desktopImageUrl?: string | null;
  desktopPublicId?: string | null;
  mobileImageUrl?: string | null;
  mobilePublicId?: string | null;
  imageAltText?: string | null;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  targetType?: CmsBannerTargetType;
  targetRefId?: string | null;
  themeVariant?: CmsBannerTheme;
  textAlignment?: 'left' | 'center' | 'right';
  sortOrder?: number;
  startsAt?: string;
  expiresAt?: string | null;
  isActive?: boolean;
  actorId?: string | null;
}

export type UpdateBannerRecordInput = Partial<CreateBannerRecordInput>;

export interface UpsertFeaturedCategoryInput {
  categoryId: string;
  customTitle?: string | null;
  subtitle?: string | null;
  badgeText?: string | null;
  coverImageUrl?: string | null;
  coverPublicId?: string | null;
  imageAltText?: string | null;
  accentColor?: string | null;
  sortOrder?: number;
  startsAt?: string;
  expiresAt?: string | null;
  isActive?: boolean;
  actorId?: string | null;
}

export interface UpsertFeaturedShopInput {
  shopId: string;
  headline?: string | null;
  badgeText?: string | null;
  coverImageUrl?: string | null;
  coverPublicId?: string | null;
  imageAltText?: string | null;
  sortOrder?: number;
  startsAt?: string;
  expiresAt?: string | null;
  isActive?: boolean;
  actorId?: string | null;
}

export interface CreateCmsPageInput {
  slug: string;
  title: string;
  pageType: CmsPageType;
  summary?: string | null;
  content: string;
  heroImageUrl?: string | null;
  heroPublicId?: string | null;
  heroAltText?: string | null;
  metaTitle?: string | null;
  metaDescription?: string | null;
  isPublished?: boolean;
  actorId?: string | null;
}

export interface UpdateCmsPageInput {
  slug?: string;
  title?: string;
  pageType?: CmsPageType;
  summary?: string | null;
  content?: string;
  heroImageUrl?: string | null;
  heroPublicId?: string | null;
  heroAltText?: string | null;
  metaTitle?: string | null;
  metaDescription?: string | null;
  isPublished?: boolean;
  changeNote?: string | null;
  actorId?: string | null;
}

export interface CreateCmsFaqInput {
  category: CmsFaqCategory;
  question: string;
  answer: string;
  sortOrder?: number;
  isFeatured?: boolean;
  isPublished?: boolean;
  actorId?: string | null;
}

export type UpdateCmsFaqInput = Partial<CreateCmsFaqInput>;

export interface CmsRepository {
  // Banners
  listBanners(options?: { placement?: string; activeOnly?: boolean }): Promise<CmsBanner[]>;
  findBannerById(id: string): Promise<CmsBanner | null>;
  createBanner(input: CreateBannerRecordInput): Promise<CmsBanner>;
  updateBanner(id: string, input: UpdateBannerRecordInput): Promise<CmsBanner>;
  reorderBanners(orderedIds: string[]): Promise<CmsBanner[]>;
  deleteBanner(id: string): Promise<void>;
  incrementBannerClick(id: string): Promise<void>;

  // Featured Categories
  listFeaturedCategories(options?: { activeOnly?: boolean }): Promise<CmsFeaturedCategory[]>;
  findFeaturedCategoryById(id: string): Promise<CmsFeaturedCategory | null>;
  createFeaturedCategory(input: UpsertFeaturedCategoryInput): Promise<CmsFeaturedCategory>;
  updateFeaturedCategory(id: string, input: Partial<UpsertFeaturedCategoryInput>): Promise<CmsFeaturedCategory>;
  reorderFeaturedCategories(orderedIds: string[]): Promise<CmsFeaturedCategory[]>;
  deleteFeaturedCategory(id: string): Promise<void>;

  // Featured Shops
  listFeaturedShops(options?: { activeOnly?: boolean }): Promise<CmsFeaturedShop[]>;
  findFeaturedShopById(id: string): Promise<CmsFeaturedShop | null>;
  createFeaturedShop(input: UpsertFeaturedShopInput): Promise<CmsFeaturedShop>;
  updateFeaturedShop(id: string, input: Partial<UpsertFeaturedShopInput>): Promise<CmsFeaturedShop>;
  reorderFeaturedShops(orderedIds: string[]): Promise<CmsFeaturedShop[]>;
  deleteFeaturedShop(id: string): Promise<void>;

  // Static & Policy Pages
  listPages(options?: { publishedOnly?: boolean; pageType?: string }): Promise<CmsPage[]>;
  findPageBySlug(slug: string, options?: { publishedOnly?: boolean }): Promise<CmsPage | null>;
  findPageById(id: string): Promise<CmsPage | null>;
  listPageRevisions(pageId: string): Promise<CmsPageRevision[]>;
  createPage(input: CreateCmsPageInput): Promise<CmsPage>;
  updatePage(id: string, input: UpdateCmsPageInput): Promise<CmsPage>;
  deletePage(id: string): Promise<void>;

  // FAQs
  listFaqs(options?: { publishedOnly?: boolean; category?: string; search?: string; featuredOnly?: boolean }): Promise<CmsFaq[]>;
  findFaqById(id: string): Promise<CmsFaq | null>;
  createFaq(input: CreateCmsFaqInput): Promise<CmsFaq>;
  updateFaq(id: string, input: UpdateCmsFaqInput): Promise<CmsFaq>;
  reorderFaqs(orderedIds: string[]): Promise<CmsFaq[]>;
  deleteFaq(id: string): Promise<void>;
}
