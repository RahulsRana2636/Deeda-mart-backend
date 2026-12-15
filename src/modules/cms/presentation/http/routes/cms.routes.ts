import { Router, type RequestHandler } from 'express';
import type { CmsController } from '../controllers/CmsController.js';

export const createCmsRouter = (
  controller: CmsController,
  authenticate: RequestHandler,
  isAdmin: RequestHandler,
): Router => {
  const router = Router();

  // Public Storefront CMS endpoints
  router.get('/homepage', controller.getHomepageContent);
  router.get('/banners', controller.listPublicBanners);
  router.post('/banners/:id/click', controller.trackBannerClick);
  router.get('/featured-categories', controller.listPublicFeaturedCategories);
  router.get('/featured-shops', controller.listPublicFeaturedShops);
  router.get('/pages', controller.listPublicPages);
  router.get('/pages/:slug', controller.getPublicPageBySlug);
  router.get('/faqs', controller.listPublicFaqs);

  // Admin CMS Management endpoints
  router.get('/admin/banners', authenticate, isAdmin, controller.listAdminBanners);
  router.post('/admin/banners', authenticate, isAdmin, controller.createBanner);
  router.patch('/admin/banners/reorder', authenticate, isAdmin, controller.reorderBanners);
  router.put('/admin/banners/:id', authenticate, isAdmin, controller.updateBanner);
  router.delete('/admin/banners/:id', authenticate, isAdmin, controller.deleteBanner);

  router.get('/admin/featured-categories', authenticate, isAdmin, controller.listAdminFeaturedCategories);
  router.post('/admin/featured-categories', authenticate, isAdmin, controller.createFeaturedCategory);
  router.patch('/admin/featured-categories/reorder', authenticate, isAdmin, controller.reorderFeaturedCategories);
  router.put('/admin/featured-categories/:id', authenticate, isAdmin, controller.updateFeaturedCategory);
  router.delete('/admin/featured-categories/:id', authenticate, isAdmin, controller.deleteFeaturedCategory);

  router.get('/admin/featured-shops', authenticate, isAdmin, controller.listAdminFeaturedShops);
  router.post('/admin/featured-shops', authenticate, isAdmin, controller.createFeaturedShop);
  router.patch('/admin/featured-shops/reorder', authenticate, isAdmin, controller.reorderFeaturedShops);
  router.put('/admin/featured-shops/:id', authenticate, isAdmin, controller.updateFeaturedShop);
  router.delete('/admin/featured-shops/:id', authenticate, isAdmin, controller.deleteFeaturedShop);

  router.get('/admin/pages', authenticate, isAdmin, controller.listAdminPages);
  router.get('/admin/pages/:id/revisions', authenticate, isAdmin, controller.getPageRevisions);
  router.post('/admin/pages', authenticate, isAdmin, controller.createPage);
  router.put('/admin/pages/:id', authenticate, isAdmin, controller.updatePage);
  router.delete('/admin/pages/:id', authenticate, isAdmin, controller.deletePage);

  router.get('/admin/faqs', authenticate, isAdmin, controller.listAdminFaqs);
  router.post('/admin/faqs', authenticate, isAdmin, controller.createFaq);
  router.patch('/admin/faqs/reorder', authenticate, isAdmin, controller.reorderFaqs);
  router.put('/admin/faqs/:id', authenticate, isAdmin, controller.updateFaq);
  router.delete('/admin/faqs/:id', authenticate, isAdmin, controller.deleteFaq);

  return router;
};
