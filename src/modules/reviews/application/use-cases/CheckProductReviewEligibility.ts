import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { ProductReviewEligibilityDTO } from '../dto/ReviewDTO.js';
import { UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type CheckProductReviewEligibilityUseCase = (params: {
  userId: string;
  productId: string;
}) => Promise<ProductReviewEligibilityDTO>;

export const createCheckProductReviewEligibility = (
  reviewRepository: ReviewRepository,
): CheckProductReviewEligibilityUseCase => {
  return async ({ userId, productId }) => {
    if (!userId?.trim()) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (!productId?.trim()) {
      throw new ValidationError('Product ID is required.');
    }
    return reviewRepository.checkProductEligibility(userId.trim(), productId.trim());
  };
};
