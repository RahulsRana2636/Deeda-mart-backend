import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { CreateProductReviewUseCase } from '../../../application/use-cases/CreateProductReview.js';
import type { UpdateProductReviewUseCase } from '../../../application/use-cases/UpdateProductReview.js';
import type { DeleteProductReviewUseCase } from '../../../application/use-cases/DeleteProductReview.js';
import type { GetProductReviewsUseCase } from '../../../application/use-cases/GetProductReviews.js';
import type { ToggleHelpfulVoteUseCase } from '../../../application/use-cases/ToggleHelpfulVote.js';
import type { CheckProductReviewEligibilityUseCase } from '../../../application/use-cases/CheckProductReviewEligibility.js';
import type { CreateShopReviewUseCase } from '../../../application/use-cases/CreateShopReview.js';
import type { UpdateShopReviewUseCase } from '../../../application/use-cases/UpdateShopReview.js';
import type { DeleteShopReviewUseCase } from '../../../application/use-cases/DeleteShopReview.js';
import type { GetShopReviewsUseCase } from '../../../application/use-cases/GetShopReviews.js';
import type { ReportReviewUseCase } from '../../../application/use-cases/ReportReview.js';
import type { GetMyReviewsUseCase } from '../../../application/use-cases/GetMyReviews.js';
import type { GetSellerReviewsUseCase } from '../../../application/use-cases/GetSellerReviews.js';
import type { AdminReviewModerationUseCases } from '../../../application/use-cases/AdminReviewModeration.js';
import type {
  ModerationStatus,
  ProductReviewSortBy,
  ReviewTargetType,
} from '../../../domain/entities/ReviewTypes.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

export interface ReviewControllerDependencies {
  createProductReview: CreateProductReviewUseCase;
  updateProductReview: UpdateProductReviewUseCase;
  deleteProductReview: DeleteProductReviewUseCase;
  getProductReviews: GetProductReviewsUseCase;
  toggleHelpfulVote: ToggleHelpfulVoteUseCase;
  checkProductEligibility: CheckProductReviewEligibilityUseCase;
  createShopReview: CreateShopReviewUseCase;
  updateShopReview: UpdateShopReviewUseCase;
  deleteShopReview: DeleteShopReviewUseCase;
  getShopReviews: GetShopReviewsUseCase;
  reportReview: ReportReviewUseCase;
  getMyReviews: GetMyReviewsUseCase;
  getSellerReviews: GetSellerReviewsUseCase;
  adminModeration: AdminReviewModerationUseCases;
}

export interface ReviewController {
  getProductReviews(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getShopReviews(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  checkProductEligibility(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getMyReviews(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createProductReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateProductReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deleteProductReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  toggleHelpfulVote(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createShopReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateShopReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deleteShopReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  reportReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getSellerReviews(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getAdminQueue(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  moderateReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  adminUpdateReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  adminDeleteReview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  resolveReport(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createReviewController = (
  deps: ReviewControllerDependencies,
): ReviewController => ({
  async getProductReviews(req, res, next) {
    try {
      const productId = String(req.params.productId);
      const ratingFilter = req.query.rating ? Number(req.query.rating) : undefined;
      const withPhotosOnly = String(req.query.withPhotos || '').toLowerCase() === 'true';
      const sortBy = (req.query.sortBy as ProductReviewSortBy) || 'newest';
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 10;

      const data = await deps.getProductReviews({
        productId,
        viewerUserId: req.user?.id,
        ratingFilter,
        withPhotosOnly,
        sortBy,
        page,
        limit,
      });

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getShopReviews(req, res, next) {
    try {
      const shopId = String(req.params.shopId);
      const sortBy = (req.query.sortBy as 'newest' | 'highest_rating' | 'lowest_rating') || 'newest';
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 10;

      const data = await deps.getShopReviews({ shopId, sortBy, page, limit });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async checkProductEligibility(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const productId = String(req.params.productId);
      const data = await deps.checkProductEligibility({
        userId: req.user.id,
        productId,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getMyReviews(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.getMyReviews(req.user.id);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async createProductReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.createProductReview({
        userId: req.user.id,
        userRole: req.user.role,
        productId: req.body?.productId,
        orderItemId: req.body?.orderItemId,
        rating: req.body?.rating,
        title: req.body?.title,
        comment: req.body?.comment,
        images: req.body?.images,
      });
      res.status(201).json({
        success: true,
        message: 'Product review submitted successfully.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async updateProductReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.updateProductReview({
        reviewId: String(req.params.reviewId),
        actorId: req.user.id,
        actorRole: req.user.role,
        rating: req.body?.rating,
        title: req.body?.title,
        comment: req.body?.comment,
        keepImageIds: req.body?.keepImageIds,
        newImages: req.body?.newImages,
      });
      res.status(200).json({
        success: true,
        message: 'Product review updated successfully.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async deleteProductReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.deleteProductReview({
        reviewId: String(req.params.reviewId),
        actorId: req.user.id,
        actorRole: req.user.role,
        reason: req.body?.reason,
      });
      res.status(200).json({
        success: true,
        message: 'Product review deleted successfully.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async toggleHelpfulVote(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.toggleHelpfulVote({
        reviewId: String(req.params.reviewId),
        userId: req.user.id,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async createShopReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.createShopReview({
        userId: req.user.id,
        userRole: req.user.role,
        sellerOrderId: req.body?.sellerOrderId,
        shopRating: req.body?.shopRating,
        deliveryRating: req.body?.deliveryRating,
        serviceRating: req.body?.serviceRating,
        feedback: req.body?.feedback,
      });
      res.status(201).json({
        success: true,
        message: 'Shop review submitted successfully.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async updateShopReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.updateShopReview({
        reviewId: String(req.params.reviewId),
        actorId: req.user.id,
        actorRole: req.user.role,
        shopRating: req.body?.shopRating,
        deliveryRating: req.body?.deliveryRating,
        serviceRating: req.body?.serviceRating,
        feedback: req.body?.feedback,
      });
      res.status(200).json({
        success: true,
        message: 'Shop review updated successfully.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async deleteShopReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.deleteShopReview({
        reviewId: String(req.params.reviewId),
        actorId: req.user.id,
        actorRole: req.user.role,
        reason: req.body?.reason,
      });
      res.status(200).json({
        success: true,
        message: 'Shop review deleted successfully.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async reportReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.reportReview({
        reviewType: String(req.params.reviewType) as ReviewTargetType,
        reviewId: String(req.params.reviewId),
        reporterId: req.user.id,
        reporterRole: req.user.role,
        reason: req.body?.reason,
        details: req.body?.details,
      });
      res.status(201).json({
        success: true,
        message: 'Review reported for moderation.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async getSellerReviews(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.getSellerReviews({
        userId: req.user.id,
        userRole: req.user.role,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getAdminQueue(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.adminModeration.getQueue({
        actorId: req.user.id,
        actorRole: req.user.role,
        filters: {
          reviewType: (req.query.reviewType as ReviewTargetType | 'all') || 'all',
          moderationStatus: (req.query.moderationStatus as ModerationStatus | 'all') || 'all',
          reportedOnly: String(req.query.reportedOnly || '').toLowerCase() === 'true',
          search: req.query.search ? String(req.query.search) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : 50,
        },
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async moderateReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.adminModeration.moderate({
        actorId: req.user.id,
        actorRole: req.user.role,
        input: {
          reviewType: String(req.params.reviewType) as ReviewTargetType,
          reviewId: String(req.params.reviewId),
          action: req.body?.action,
          reason: req.body?.reason,
        },
      });
      res.status(200).json({
        success: true,
        message: 'Review moderation action applied.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async adminUpdateReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.adminModeration.adminUpdate({
        actorId: req.user.id,
        actorRole: req.user.role,
        input: {
          reviewType: String(req.params.reviewType) as ReviewTargetType,
          reviewId: String(req.params.reviewId),
          rating: req.body?.rating,
          title: req.body?.title,
          comment: req.body?.comment,
          shopRating: req.body?.shopRating,
          deliveryRating: req.body?.deliveryRating,
          serviceRating: req.body?.serviceRating,
          feedback: req.body?.feedback,
          moderationStatus: req.body?.moderationStatus,
          moderationReason: req.body?.moderationReason,
        },
      });
      res.status(200).json({
        success: true,
        message: 'Review updated by administrator.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async adminDeleteReview(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.adminModeration.moderate({
        actorId: req.user.id,
        actorRole: req.user.role,
        input: {
          reviewType: String(req.params.reviewType) as ReviewTargetType,
          reviewId: String(req.params.reviewId),
          action: 'delete',
          reason: req.body?.reason || 'Deleted by administrator',
        },
      });
      res.status(200).json({
        success: true,
        message: 'Review deleted by administrator.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },

  async resolveReport(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
      const data = await deps.adminModeration.resolveReport({
        actorId: req.user.id,
        actorRole: req.user.role,
        reportId: String(req.params.reportId),
        status: req.body?.status,
        resolutionNotes: req.body?.resolutionNotes,
      });
      res.status(200).json({
        success: true,
        message: 'Review report resolved.',
        data,
      });
    } catch (err) {
      next(err);
    }
  },
});
