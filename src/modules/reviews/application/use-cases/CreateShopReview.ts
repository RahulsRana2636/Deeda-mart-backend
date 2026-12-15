import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type { CreateShopReviewInputDTO, ShopReviewDTO } from '../dto/ReviewDTO.js';
import { validateReviewText, validateStarRating } from '../../domain/entities/ReviewTypes.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface CreateShopReviewDependencies {
  reviewRepository: ReviewRepository;
  eventBus?: IEventBus;
}

export type CreateShopReviewUseCase = (input: CreateShopReviewInputDTO) => Promise<ShopReviewDTO>;

export const createCreateShopReview = ({
  reviewRepository,
  eventBus,
}: CreateShopReviewDependencies): CreateShopReviewUseCase => {
  return async (input) => {
    if (!input.userId?.trim()) {
      throw new UnauthorizedError('Authentication required to submit a shop review.');
    }
    if ((input.userRole || '').trim().toLowerCase() === 'shopkeeper') {
      throw new ForbiddenError('Shopkeepers cannot submit customer reviews.');
    }
    if (!input.sellerOrderId?.trim()) {
      throw new ValidationError('sellerOrderId is required.');
    }

    const shopRating = validateStarRating(input.shopRating, 'Shop rating');
    const deliveryRating = validateStarRating(input.deliveryRating, 'Delivery experience rating');
    const serviceRating = validateStarRating(input.serviceRating, 'Seller service rating');
    const feedback = validateReviewText(input.feedback, 'Shop feedback');

    const created = await reviewRepository.createShopReviewAtomically({
      userId: input.userId.trim(),
      sellerOrderId: input.sellerOrderId.trim(),
      shopRating,
      deliveryRating,
      serviceRating,
      feedback,
    });

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.REVIEW_SUBMITTED, {
        reviewType: 'shop',
        reviewId: created.id,
        shopId: created.shopId,
        shopName: created.shopName || 'Shop',
        rating: created.shopRating,
        authorId: created.userId,
        authorName: created.authorName,
      }),
    );

    return created;
  };
};
