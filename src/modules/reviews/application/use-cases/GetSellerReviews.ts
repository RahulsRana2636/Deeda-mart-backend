import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { SellerReviewsOverviewDTO } from '../dto/ReviewDTO.js';
import { ForbiddenError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export type GetSellerReviewsUseCase = (params: {
  userId: string;
  userRole: string;
}) => Promise<SellerReviewsOverviewDTO>;

export const createGetSellerReviews = (
  reviewRepository: ReviewRepository,
): GetSellerReviewsUseCase => {
  return async ({ userId, userRole }) => {
    if (!userId?.trim()) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (userRole !== 'shopkeeper' && userRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers or admins can view seller reviews.');
    }
    return reviewRepository.getSellerReviewsOverview(userId.trim());
  };
};
