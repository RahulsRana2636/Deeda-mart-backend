import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type {
  AdminModerationActionInputDTO,
  AdminReviewFilterOptions,
  AdminUpdateReviewInputDTO,
  ProductReviewDTO,
  ReviewReportDTO,
  ShopReviewDTO,
} from '../dto/ReviewDTO.js';
import {
  MODERATION_STATUSES,
  validateOptionalReviewTitle,
  validateReviewText,
  validateStarRating,
  type ReviewReportStatus,
} from '../../domain/entities/ReviewTypes.js';
import { cleanupReviewImages } from './reviewImageHelper.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface AdminModerationDependencies {
  reviewRepository: ReviewRepository;
  mediaStorage: MediaStoragePort;
  eventBus?: IEventBus;
}

const assertAdmin = (actorId: string, actorRole: string): void => {
  if (!actorId?.trim()) {
    throw new UnauthorizedError('Authentication required.');
  }
  if ((actorRole || '').trim().toLowerCase() !== 'admin') {
    throw new ForbiddenError('Only platform administrators can perform review moderation.');
  }
};

export const createAdminReviewModerationUseCases = ({
  reviewRepository,
  mediaStorage,
  eventBus,
}: AdminModerationDependencies) => ({
  getQueue: async (params: {
    actorId: string;
    actorRole: string;
    filters: AdminReviewFilterOptions;
  }): Promise<{
    productReviews: ProductReviewDTO[];
    shopReviews: ShopReviewDTO[];
    reports: ReviewReportDTO[];
  }> => {
    assertAdmin(params.actorId, params.actorRole);
    return reviewRepository.getAdminReviewsQueue(params.filters);
  },

  moderate: async (params: {
    actorId: string;
    actorRole: string;
    input: Omit<AdminModerationActionInputDTO, 'adminId'>;
  }) => {
    assertAdmin(params.actorId, params.actorRole);
    const { reviewType, reviewId, action, reason } = params.input;
    if (reviewType !== 'product' && reviewType !== 'shop') {
      throw new ValidationError('reviewType must be product or shop.');
    }
    if (!reviewId?.trim()) {
      throw new ValidationError('Review ID is required.');
    }

    let existingProductReview: ProductReviewDTO | null = null;
    let existingShopReview: ShopReviewDTO | null = null;

    if (reviewType === 'product') {
      existingProductReview = await reviewRepository.findProductReviewById(reviewId.trim());
      if (!existingProductReview) throw new NotFoundError('Product review not found.');
    } else {
      existingShopReview = await reviewRepository.findShopReviewById(reviewId.trim());
      if (!existingShopReview) throw new NotFoundError('Shop review not found.');
    }

    const result = await reviewRepository.moderateReviewAtomically({
      reviewType,
      reviewId: reviewId.trim(),
      adminId: params.actorId.trim(),
      action,
      reason: reason?.trim() || null,
    });

    if (action === 'delete' && existingProductReview) {
      await cleanupReviewImages(
        mediaStorage,
        (existingProductReview.images || []).map((img) => img.publicId),
      );
    }

    const authorId = existingProductReview?.userId || existingShopReview?.userId;
    if (authorId && (action === 'hide' || action === 'reject' || action === 'delete')) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REVIEW_MODERATED, {
          reviewType,
          reviewId: reviewId.trim(),
          authorId,
          action,
          newStatus: result.newStatus,
          reason: reason?.trim() || null,
        }),
      );
    }

    return result;
  },

  adminUpdate: async (params: {
    actorId: string;
    actorRole: string;
    input: Omit<AdminUpdateReviewInputDTO, 'adminId'>;
  }): Promise<ProductReviewDTO | ShopReviewDTO> => {
    assertAdmin(params.actorId, params.actorRole);
    const { input } = params;
    if (input.reviewType !== 'product' && input.reviewType !== 'shop') {
      throw new ValidationError('reviewType must be product or shop.');
    }
    if (!input.reviewId?.trim()) {
      throw new ValidationError('Review ID is required.');
    }
    if (
      input.moderationStatus !== undefined &&
      !MODERATION_STATUSES.includes(input.moderationStatus)
    ) {
      throw new ValidationError('Invalid moderation status.');
    }

    const sanitized: AdminUpdateReviewInputDTO = {
      ...input,
      adminId: params.actorId.trim(),
      reviewId: input.reviewId.trim(),
    };

    if (input.reviewType === 'product') {
      if (input.rating !== undefined) {
        sanitized.rating = validateStarRating(input.rating, 'Product rating');
      }
      if (input.title !== undefined) {
        sanitized.title = validateOptionalReviewTitle(input.title);
      }
      if (input.comment !== undefined) {
        sanitized.comment = validateReviewText(input.comment, 'Review text');
      }
    } else {
      if (input.shopRating !== undefined) {
        sanitized.shopRating = validateStarRating(input.shopRating, 'Shop rating');
      }
      if (input.deliveryRating !== undefined) {
        sanitized.deliveryRating = validateStarRating(input.deliveryRating, 'Delivery experience rating');
      }
      if (input.serviceRating !== undefined) {
        sanitized.serviceRating = validateStarRating(input.serviceRating, 'Seller service rating');
      }
      if (input.feedback !== undefined) {
        sanitized.feedback = validateReviewText(input.feedback, 'Shop feedback');
      }
    }

    return reviewRepository.adminUpdateReview(sanitized);
  },

  resolveReport: async (params: {
    actorId: string;
    actorRole: string;
    reportId: string;
    status: Exclude<ReviewReportStatus, 'pending'>;
    resolutionNotes?: string | null;
  }): Promise<ReviewReportDTO> => {
    assertAdmin(params.actorId, params.actorRole);
    if (!params.reportId?.trim()) {
      throw new ValidationError('Report ID is required.');
    }
    if (params.status !== 'reviewed_action_taken' && params.status !== 'dismissed') {
      throw new ValidationError('status must be reviewed_action_taken or dismissed.');
    }
    return reviewRepository.resolveReviewReport({
      reportId: params.reportId.trim(),
      adminId: params.actorId.trim(),
      status: params.status,
      resolutionNotes: params.resolutionNotes?.trim() || null,
    });
  },
});

export type AdminReviewModerationUseCases = ReturnType<typeof createAdminReviewModerationUseCases>;
