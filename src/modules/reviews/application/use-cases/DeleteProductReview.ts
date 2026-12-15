import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { DeleteReviewInputDTO } from '../dto/ReviewDTO.js';
import { assertCanMutateReview } from '../../domain/entities/ReviewTypes.js';
import { cleanupReviewImages } from './reviewImageHelper.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface DeleteProductReviewDependencies {
  reviewRepository: ReviewRepository;
  mediaStorage: MediaStoragePort;
}

export type DeleteProductReviewUseCase = (input: DeleteReviewInputDTO) => Promise<{ deleted: true }>;

export const createDeleteProductReview = ({
  reviewRepository,
  mediaStorage,
}: DeleteProductReviewDependencies): DeleteProductReviewUseCase => {
  return async (input) => {
    if (!input.actorId?.trim()) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (!input.reviewId?.trim()) {
      throw new ValidationError('Review ID is required.');
    }

    const existing = await reviewRepository.findProductReviewById(input.reviewId.trim());
    if (!existing) {
      throw new NotFoundError('Product review not found.');
    }

    assertCanMutateReview({
      actorId: input.actorId.trim(),
      actorRole: input.actorRole,
      reviewAuthorId: existing.userId,
      action: 'delete',
    });

    if ((input.actorRole || '').trim().toLowerCase() === 'admin') {
      await reviewRepository.moderateReviewAtomically({
        reviewType: 'product',
        reviewId: existing.id,
        adminId: input.actorId.trim(),
        action: 'delete',
        reason: input.reason?.trim() || 'Deleted by admin',
      });
    } else {
      await reviewRepository.softDeleteProductReview(
        existing.id,
        input.actorId.trim(),
        input.reason?.trim() || 'Deleted by author',
      );
    }

    await cleanupReviewImages(
      mediaStorage,
      (existing.images || []).map((img) => img.publicId),
    );

    return { deleted: true };
  };
};
