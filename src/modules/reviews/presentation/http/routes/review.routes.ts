import { Router, type RequestHandler } from 'express';
import type { ReviewController } from '../controllers/ReviewController.js';
import {
  optionalAuthenticate,
  validateReviewTypeParam,
  validateUuidParam,
} from '../middlewares/reviewValidation.js';

export const createReviewRouter = (
  reviewController: ReviewController,
  authenticate: RequestHandler,
  allowRoles: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();

  const customerOrAdminAuth = [authenticate, allowRoles('user', 'wholesaler', 'admin')];
  const sellerReadOnlyAuth = [authenticate, allowRoles('shopkeeper', 'admin')];
  const adminOnlyAuth = [authenticate, allowRoles('admin')];

  // Public read routes (optional auth adds userHasVotedHelpful)
  router.get(
    '/products/:productId',
    optionalAuthenticate,
    validateUuidParam('productId'),
    reviewController.getProductReviews,
  );
  router.get(
    '/shops/:shopId',
    optionalAuthenticate,
    validateUuidParam('shopId'),
    reviewController.getShopReviews,
  );

  // Customer eligibility & dashboard
  router.get(
    '/eligibility/product/:productId',
    authenticate,
    validateUuidParam('productId'),
    reviewController.checkProductEligibility,
  );
  router.get('/my', authenticate, reviewController.getMyReviews);

  // Shopkeeper read-only overview
  router.get('/seller', ...sellerReadOnlyAuth, reviewController.getSellerReviews);

  // Admin moderation routes
  router.get('/admin', ...adminOnlyAuth, reviewController.getAdminQueue);
  router.patch(
    '/admin/:reviewType/:reviewId/moderate',
    ...adminOnlyAuth,
    validateReviewTypeParam,
    validateUuidParam('reviewId'),
    reviewController.moderateReview,
  );
  router.patch(
    '/admin/:reviewType/:reviewId',
    ...adminOnlyAuth,
    validateReviewTypeParam,
    validateUuidParam('reviewId'),
    reviewController.adminUpdateReview,
  );
  router.delete(
    '/admin/:reviewType/:reviewId',
    ...adminOnlyAuth,
    validateReviewTypeParam,
    validateUuidParam('reviewId'),
    reviewController.adminDeleteReview,
  );
  router.post(
    '/admin/reports/:reportId/resolve',
    ...adminOnlyAuth,
    validateUuidParam('reportId'),
    reviewController.resolveReport,
  );

  // Product review mutations (shopkeepers explicitly blocked)
  router.post('/products', ...customerOrAdminAuth, reviewController.createProductReview);
  router.patch(
    '/products/:reviewId',
    ...customerOrAdminAuth,
    validateUuidParam('reviewId'),
    reviewController.updateProductReview,
  );
  router.delete(
    '/products/:reviewId',
    ...customerOrAdminAuth,
    validateUuidParam('reviewId'),
    reviewController.deleteProductReview,
  );
  router.post(
    '/products/:reviewId/helpful',
    authenticate,
    validateUuidParam('reviewId'),
    reviewController.toggleHelpfulVote,
  );

  // Shop review mutations (shopkeepers explicitly blocked)
  router.post('/shops', ...customerOrAdminAuth, reviewController.createShopReview);
  router.patch(
    '/shops/:reviewId',
    ...customerOrAdminAuth,
    validateUuidParam('reviewId'),
    reviewController.updateShopReview,
  );
  router.delete(
    '/shops/:reviewId',
    ...customerOrAdminAuth,
    validateUuidParam('reviewId'),
    reviewController.deleteShopReview,
  );

  // Report review (customers & shopkeepers can report abusive/fake reviews)
  router.post(
    '/:reviewType/:reviewId/report',
    authenticate,
    validateReviewTypeParam,
    validateUuidParam('reviewId'),
    reviewController.reportReview,
  );

  return router;
};
