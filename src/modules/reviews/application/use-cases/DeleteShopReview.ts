import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { DeleteReviewInputDTO } from '../dto/ReviewDTO.js';
import { assertCanMutateReview } from '../../domain/entities/ReviewTypes.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type DeleteShopReviewUseCase = (input: DeleteReviewInputDTO) => Promise<{ deleted: true }>;

export const createDeleteShopReview = (
  reviewRepository: ReviewRepository,
): DeleteShopReviewUseCase => {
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
      action: 'delete',
    });

    if ((input.actorRole || '').trim().toLowerCase() === 'admin') {
      await reviewRepository.moderateReviewAtomically({
        reviewType: 'shop',
        reviewId: existing.id,
        adminId: input.actorId.trim(),
        action: 'delete',
        reason: input.reason?.trim() || 'Deleted by admin',
      });
    } else {
      await reviewRepository.softDeleteShopReview(
        existing.id,
        input.actorId.trim(),
        input.reason?.trim() || 'Deleted by author',
      );
    }

    return { deleted: true };
  };
};
