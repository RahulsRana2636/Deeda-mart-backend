import { Router, type RequestHandler } from 'express';
import type { SearchController } from '../controllers/SearchController.js';
import {
  optionalAuthenticate,
  validateUuidParam,
} from '../../../../engagement/presentation/http/middlewares/engagementValidation.js';

export const createSearchRouter = (
  controller: SearchController,
  authenticate: RequestHandler,
  allowRoles: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();

  // Public Discovery & Autocomplete (with optional auth personalization/history)
  router.get('/products', optionalAuthenticate, controller.searchProducts);
  router.get('/suggestions', optionalAuthenticate, controller.getSuggestions);
  router.get('/facets', controller.getFacets);
  router.get('/trending', controller.getTrending);

  // Search History (authenticated + optional auth query recording)
  router.get('/history', authenticate, controller.getHistory);
  router.post('/history', optionalAuthenticate, controller.recordHistory);
  router.post('/history/merge', authenticate, controller.mergeHistory);
  router.delete(
    '/history/:id',
    authenticate,
    validateUuidParam('id'),
    controller.deleteHistoryItem,
  );
  router.delete('/history', authenticate, controller.clearHistory);

  // Search Analytics Click Tracking & Admin Summary
  router.post('/analytics/click', optionalAuthenticate, controller.recordClick);
  router.get(
    '/admin/analytics',
    authenticate,
    allowRoles('admin'),
    controller.getAdminAnalytics,
  );

  return router;
};
