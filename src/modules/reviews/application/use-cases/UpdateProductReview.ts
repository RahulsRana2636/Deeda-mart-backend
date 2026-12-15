import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import type { ProductReviewDTO, UpdateProductReviewInputDTO } from '../dto/ReviewDTO.js';
import {
  assertCanMutateReview,
  validateOptionalReviewTitle,
  validateReviewText,
  validateStarRating,
} from '../../domain/entities/ReviewTypes.js';
import { cleanupReviewImages, uploadReviewImages } from './reviewImageHelper.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface UpdateProductReviewDependencies {
  reviewRepository: ReviewRepository;
  mediaStorage: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  maxImages?: number;
}

export type UpdateProductReviewUseCase = (
  input: UpdateProductReviewInputDTO,
) => Promise<ProductReviewDTO>;

export const createUpdateProductReview = ({
  reviewRepository,
  mediaStorage,
  mediaUseCases,
  maxImages = 5,
}: UpdateProductReviewDependencies): UpdateProductReviewUseCase => {
  return async (input) => {
    if (!input.actorId?.trim()) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (!input.reviewId?.trim()) {
      throw new ValidationError('Review ID is required.');
    }

    const existing = await reviewRepository.findProductReviewById(
      input.reviewId.trim(),
      input.actorId.trim(),
    );
    if (!existing) {
      throw new NotFoundError('Product review not found.');
    }

    assertCanMutateReview({
      actorId: input.actorId.trim(),
      actorRole: input.actorRole,
      reviewAuthorId: existing.userId,
      action: 'update',
    });

    const rating =
      input.rating !== undefined ? validateStarRating(input.rating, 'Product rating') : undefined;
    const title =
      input.title !== undefined ? validateOptionalReviewTitle(input.title) : undefined;
    const comment =
      input.comment !== undefined ? validateReviewText(input.comment, 'Review text') : undefined;

    const existingImages = existing.images || [];
    const keepIds = Array.isArray(input.keepImageIds)
      ? input.keepImageIds.filter(Boolean)
      : existingImages.map((img) => img.id);

    const retainedImages = existingImages.filter((img) => keepIds.includes(img.id));
    const removedImages = existingImages.filter((img) => !keepIds.includes(img.id));
    const newImageInputs = Array.isArray(input.newImages) ? input.newImages : [];

    if (retainedImages.length + newImageInputs.length > maxImages) {
      throw new ValidationError(`At most ${maxImages} images are allowed per product review.`);
    }

    const uploaded = await uploadReviewImages({
      mediaStorage,
      mediaUseCases,
      uploadedBy: input.actorId.trim(),
      entityId: existing.productId,
      images: newImageInputs,
      folder: `reviews/products/${existing.productId}`,
      prefix: `rev_${existing.userId.slice(0, 8)}`,
      maxImages,
    });

    try {
      const updated = await reviewRepository.updateProductReview({
        reviewId: existing.id,
        rating,
        title,
        comment,
        keepImageIds: retainedImages.map((img) => img.id),
        addedImages: uploaded,
      });

      await cleanupReviewImages(
        mediaStorage,
        removedImages.map((img) => img.publicId),
      );

      return updated;
    } catch (err) {
      await cleanupReviewImages(
        mediaStorage,
        uploaded.map((img) => img.publicId),
      );
      throw err;
    }
  };
};
