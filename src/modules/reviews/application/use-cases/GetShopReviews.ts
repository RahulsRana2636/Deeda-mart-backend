import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { PaginatedShopReviewsDTO, ShopReviewQueryOptions } from '../dto/ReviewDTO.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type GetShopReviewsUseCase = (
  options: ShopReviewQueryOptions,
) => Promise<PaginatedShopReviewsDTO>;

export const createGetShopReviews = (
  reviewRepository: ReviewRepository,
): GetShopReviewsUseCase => {
  return async (options) => {
    if (!options.shopId?.trim()) {
      throw new ValidationError('Shop ID is required.');
    }
    return reviewRepository.findShopReviews({
      ...options,
      shopId: options.shopId.trim(),
      page: Math.max(1, options.page || 1),
      limit: Math.min(50, Math.max(1, options.limit || 10)),
    });
  };
};
