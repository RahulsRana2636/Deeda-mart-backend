import type { NextFunction, Request, Response } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { CmsUseCases } from '../../../application/use-cases/CmsUseCases.js';

export interface CmsController {
  // Public
  getHomepageContent(req: Request, res: Response, next: NextFunction): Promise<void>;
  listPublicBanners(req: Request, res: Response, next: NextFunction): Promise<void>;
  trackBannerClick(req: Request, res: Response, next: NextFunction): Promise<void>;
  listPublicFeaturedCategories(req: Request, res: Response, next: NextFunction): Promise<void>;
  listPublicFeaturedShops(req: Request, res: Response, next: NextFunction): Promise<void>;
  listPublicPages(req: Request, res: Response, next: NextFunction): Promise<void>;
  getPublicPageBySlug(req: Request, res: Response, next: NextFunction): Promise<void>;
  listPublicFaqs(req: Request, res: Response, next: NextFunction): Promise<void>;

  // Admin
  listAdminBanners(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createBanner(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateBanner(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  reorderBanners(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deleteBanner(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;

  listAdminFeaturedCategories(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createFeaturedCategory(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateFeaturedCategory(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  reorderFeaturedCategories(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deleteFeaturedCategory(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;

  listAdminFeaturedShops(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createFeaturedShop(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateFeaturedShop(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  reorderFeaturedShops(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deleteFeaturedShop(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;

  listAdminPages(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getPageRevisions(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createPage(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updatePage(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deletePage(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;

  listAdminFaqs(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createFaq(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateFaq(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  reorderFaqs(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deleteFaq(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createCmsController = (cmsUseCases: CmsUseCases): CmsController => ({
  getHomepageContent: async (_req, res, next) => {
    try {
      const data = await cmsUseCases.getHomepageContent();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  listPublicBanners: async (req, res, next) => {
    try {
      const placement = req.query.placement ? String(req.query.placement) : undefined;
      const banners = await cmsUseCases.listPublicBanners(placement);
      res.status(200).json({ success: true, banners });
    } catch (err) {
      next(err);
    }
  },

  trackBannerClick: async (req, res, next) => {
    try {
      await cmsUseCases.trackBannerClick(String(req.params.id));
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  },

  listPublicFeaturedCategories: async (_req, res, next) => {
    try {
      const categories = await cmsUseCases.listPublicFeaturedCategories();
      res.status(200).json({ success: true, categories });
    } catch (err) {
      next(err);
    }
  },

  listPublicFeaturedShops: async (_req, res, next) => {
    try {
      const shops = await cmsUseCases.listPublicFeaturedShops();
      res.status(200).json({ success: true, shops });
    } catch (err) {
      next(err);
    }
  },

  listPublicPages: async (req, res, next) => {
    try {
      const pageType = req.query.pageType ? String(req.query.pageType) : undefined;
      const pages = await cmsUseCases.listPublicPages(pageType);
      res.status(200).json({ success: true, pages });
    } catch (err) {
      next(err);
    }
  },

  getPublicPageBySlug: async (req, res, next) => {
    try {
      const page = await cmsUseCases.getPublicPageBySlug(String(req.params.slug));
      res.status(200).json({ success: true, page });
    } catch (err) {
      next(err);
    }
  },

  listPublicFaqs: async (req, res, next) => {
    try {
      const faqs = await cmsUseCases.listPublicFaqs({
        category: req.query.category ? String(req.query.category) : undefined,
        search: req.query.q ? String(req.query.q) : undefined,
      });
      res.status(200).json({ success: true, faqs });
    } catch (err) {
      next(err);
    }
  },

  listAdminBanners: async (req, res, next) => {
    try {
      const placement = req.query.placement ? String(req.query.placement) : undefined;
      const banners = await cmsUseCases.listAdminBanners(placement);
      res.status(200).json({ success: true, banners });
    } catch (err) {
      next(err);
    }
  },

  createBanner: async (req, res, next) => {
    try {
      const banner = await cmsUseCases.createBanner({
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(201).json({ success: true, banner });
    } catch (err) {
      next(err);
    }
  },

  updateBanner: async (req, res, next) => {
    try {
      const banner = await cmsUseCases.updateBanner(String(req.params.id), {
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(200).json({ success: true, banner });
    } catch (err) {
      next(err);
    }
  },

  reorderBanners: async (req, res, next) => {
    try {
      const banners = await cmsUseCases.reorderBanners(
        req.body?.orderedIds || [],
        req.user?.id ?? null,
      );
      res.status(200).json({ success: true, banners });
    } catch (err) {
      next(err);
    }
  },

  deleteBanner: async (req, res, next) => {
    try {
      await cmsUseCases.deleteBanner(String(req.params.id), req.user?.id ?? null);
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  },

  listAdminFeaturedCategories: async (_req, res, next) => {
    try {
      const categories = await cmsUseCases.listAdminFeaturedCategories();
      res.status(200).json({ success: true, categories });
    } catch (err) {
      next(err);
    }
  },

  createFeaturedCategory: async (req, res, next) => {
    try {
      const item = await cmsUseCases.createFeaturedCategory({
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(201).json({ success: true, category: item });
    } catch (err) {
      next(err);
    }
  },

  updateFeaturedCategory: async (req, res, next) => {
    try {
      const item = await cmsUseCases.updateFeaturedCategory(String(req.params.id), {
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(200).json({ success: true, category: item });
    } catch (err) {
      next(err);
    }
  },

  reorderFeaturedCategories: async (req, res, next) => {
    try {
      const categories = await cmsUseCases.reorderFeaturedCategories(
        req.body?.orderedIds || [],
        req.user?.id ?? null,
      );
      res.status(200).json({ success: true, categories });
    } catch (err) {
      next(err);
    }
  },

  deleteFeaturedCategory: async (req, res, next) => {
    try {
      await cmsUseCases.deleteFeaturedCategory(String(req.params.id), req.user?.id ?? null);
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  },

  listAdminFeaturedShops: async (_req, res, next) => {
    try {
      const shops = await cmsUseCases.listAdminFeaturedShops();
      res.status(200).json({ success: true, shops });
    } catch (err) {
      next(err);
    }
  },

  createFeaturedShop: async (req, res, next) => {
    try {
      const item = await cmsUseCases.createFeaturedShop({
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(201).json({ success: true, shop: item });
    } catch (err) {
      next(err);
    }
  },

  updateFeaturedShop: async (req, res, next) => {
    try {
      const item = await cmsUseCases.updateFeaturedShop(String(req.params.id), {
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(200).json({ success: true, shop: item });
    } catch (err) {
      next(err);
    }
  },

  reorderFeaturedShops: async (req, res, next) => {
    try {
      const shops = await cmsUseCases.reorderFeaturedShops(
        req.body?.orderedIds || [],
        req.user?.id ?? null,
      );
      res.status(200).json({ success: true, shops });
    } catch (err) {
      next(err);
    }
  },

  deleteFeaturedShop: async (req, res, next) => {
    try {
      await cmsUseCases.deleteFeaturedShop(String(req.params.id), req.user?.id ?? null);
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  },

  listAdminPages: async (req, res, next) => {
    try {
      const pageType = req.query.pageType ? String(req.query.pageType) : undefined;
      const pages = await cmsUseCases.listAdminPages(pageType);
      res.status(200).json({ success: true, pages });
    } catch (err) {
      next(err);
    }
  },

  getPageRevisions: async (req, res, next) => {
    try {
      const revisions = await cmsUseCases.getPageRevisions(String(req.params.id));
      res.status(200).json({ success: true, revisions });
    } catch (err) {
      next(err);
    }
  },

  createPage: async (req, res, next) => {
    try {
      const page = await cmsUseCases.createPage({
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(201).json({ success: true, page });
    } catch (err) {
      next(err);
    }
  },

  updatePage: async (req, res, next) => {
    try {
      const page = await cmsUseCases.updatePage(String(req.params.id), {
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(200).json({ success: true, page });
    } catch (err) {
      next(err);
    }
  },

  deletePage: async (req, res, next) => {
    try {
      await cmsUseCases.deletePage(String(req.params.id), req.user?.id ?? null);
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  },

  listAdminFaqs: async (req, res, next) => {
    try {
      const faqs = await cmsUseCases.listAdminFaqs({
        category: req.query.category ? String(req.query.category) : undefined,
        search: req.query.q ? String(req.query.q) : undefined,
      });
      res.status(200).json({ success: true, faqs });
    } catch (err) {
      next(err);
    }
  },

  createFaq: async (req, res, next) => {
    try {
      const faq = await cmsUseCases.createFaq({
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(201).json({ success: true, faq });
    } catch (err) {
      next(err);
    }
  },

  updateFaq: async (req, res, next) => {
    try {
      const faq = await cmsUseCases.updateFaq(String(req.params.id), {
        ...req.body,
        actorId: req.user?.id ?? null,
      });
      res.status(200).json({ success: true, faq });
    } catch (err) {
      next(err);
    }
  },

  reorderFaqs: async (req, res, next) => {
    try {
      const faqs = await cmsUseCases.reorderFaqs(
        req.body?.orderedIds || [],
        req.user?.id ?? null,
      );
      res.status(200).json({ success: true, faqs });
    } catch (err) {
      next(err);
    }
  },

  deleteFaq: async (req, res, next) => {
    try {
      await cmsUseCases.deleteFaq(String(req.params.id), req.user?.id ?? null);
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  },
});
