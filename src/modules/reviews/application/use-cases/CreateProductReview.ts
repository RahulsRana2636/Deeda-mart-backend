import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type { CreateProductReviewInputDTO, ProductReviewDTO } from '../dto/ReviewDTO.js';
import {
  validateOptionalReviewTitle,
  validateReviewText,
  validateStarRating,
} from '../../domain/entities/ReviewTypes.js';
import { uploadReviewImages, cleanupReviewImages } from './reviewImageHelper.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface CreateProductReviewDependencies {
  reviewRepository: ReviewRepository;
  mediaStorage: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  eventBus?: IEventBus;
  maxImages?: number;
}

export type CreateProductReviewUseCase = (
  input: CreateProductReviewInputDTO,
) => Promise<ProductReviewDTO>;

export const createCreateProductReview = ({
  reviewRepository,
  mediaStorage,
  mediaUseCases,
  eventBus,
  maxImages = 5,
}: CreateProductReviewDependencies): CreateProductReviewUseCase => {
  return async (input) => {
    if (!input.userId?.trim()) {
      throw new UnauthorizedError('Authentication required to submit a product review.');
    }
    if ((input.userRole || '').trim().toLowerCase() === 'shopkeeper') {
      throw new ForbiddenError('Shopkeepers cannot submit customer reviews.');
    }
    if (!input.productId?.trim() || !input.orderItemId?.trim()) {
      throw new ValidationError('productId and orderItemId are required.');
    }

    const rating = validateStarRating(input.rating, 'Product rating');
    const title = validateOptionalReviewTitle(input.title);
    const comment = validateReviewText(input.comment, 'Review text');
    const imageInputs = Array.isArray(input.images) ? input.images : [];

    const uploaded = await uploadReviewImages({
      mediaStorage,
      mediaUseCases,
      uploadedBy: input.userId.trim(),
      entityId: input.productId.trim(),
      images: imageInputs,
      folder: `reviews/products/${input.productId.trim()}`,
      prefix: `rev_${input.userId.trim().slice(0, 8)}`,
      maxImages,
    });

    try {
      const created = await reviewRepository.createProductReviewAtomically({
        userId: input.userId.trim(),
        productId: input.productId.trim(),
        orderItemId: input.orderItemId.trim(),
        rating,
        title,
        comment,
        images: uploaded,
      });

      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REVIEW_SUBMITTED, {
          reviewType: 'product',
          reviewId: created.id,
          productId: created.productId,
          productName: created.productName || 'Product',
          shopId: created.shopId || null,
          rating: created.rating,
          authorId: created.userId,
          authorName: created.authorName,
        }),
      );

      return created;
    } catch (err) {
      await cleanupReviewImages(
        mediaStorage,
        uploaded.map((u) => u.publicId),
      );
      throw err;
    }
  };
};
