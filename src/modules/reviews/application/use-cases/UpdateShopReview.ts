import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { ShopReviewDTO, UpdateShopReviewInputDTO } from '../dto/ReviewDTO.js';
import {
  assertCanMutateReview,
  validateReviewText,
  validateStarRating,
} from '../../domain/entities/ReviewTypes.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type UpdateShopReviewUseCase = (input: UpdateShopReviewInputDTO) => Promise<ShopReviewDTO>;

export const createUpdateShopReview = (
  reviewRepository: ReviewRepository,
): UpdateShopReviewUseCase => {
  return async (input) => {
    if (!input.actorId?.trim()) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (!input.reviewId?.trim()) {
      throw new ValidationError('Review ID is required.');
    }

    const existing = await reviewRepository.findShopReviewById(input.reviewId.trim());
    if (!existing) {
      throw new NotFoundError('Shop review not found.');
    }

    assertCanMutateReview({
      actorId: input.actorId.trim(),
      actorRole: input.actorRole,
      reviewAuthorId: existing.userId,
      action: 'update',
    });

    const shopRating =
      input.shopRating !== undefined
        ? validateStarRating(input.shopRating, 'Shop rating')
        : undefined;
    const deliveryRating =
      input.deliveryRating !== undefined
        ? validateStarRating(input.deliveryRating, 'Delivery experience rating')
        : undefined;
    const serviceRating =
      input.serviceRating !== undefined
        ? validateStarRating(input.serviceRating, 'Seller service rating')
        : undefined;
    const feedback =
      input.feedback !== undefined ? validateReviewText(input.feedback, 'Shop feedback') : undefined;

    return reviewRepository.updateShopReview({
      reviewId: existing.id,
      shopRating,
      deliveryRating,
      serviceRating,
      feedback,
    });
  };
};
