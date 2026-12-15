import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { CustomerMyReviewsDTO } from '../dto/ReviewDTO.js';
import { UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export type GetMyReviewsUseCase = (userId: string) => Promise<CustomerMyReviewsDTO>;

export const createGetMyReviews = (reviewRepository: ReviewRepository): GetMyReviewsUseCase => {
  return async (userId) => {
    if (!userId?.trim()) {
      throw new UnauthorizedError('Authentication required.');
    }
    return reviewRepository.getCustomerMyReviews(userId.trim());
  };
};
