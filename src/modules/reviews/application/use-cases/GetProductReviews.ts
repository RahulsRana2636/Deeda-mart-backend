import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { PaginatedProductReviewsDTO, ProductReviewQueryOptions } from '../dto/ReviewDTO.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type GetProductReviewsUseCase = (
  options: ProductReviewQueryOptions,
) => Promise<PaginatedProductReviewsDTO>;

export const createGetProductReviews = (
  reviewRepository: ReviewRepository,
): GetProductReviewsUseCase => {
  return async (options) => {
    if (!options.productId?.trim()) {
      throw new ValidationError('Product ID is required.');
    }
    return reviewRepository.findProductReviews({
      ...options,
      productId: options.productId.trim(),
      page: Math.max(1, options.page || 1),
      limit: Math.min(50, Math.max(1, options.limit || 10)),
    });
  };
};
