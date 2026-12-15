import type { EngagementRepository } from '../ports/EngagementRepository.js';
import type {
  GetRecommendationsQueryDTO,
  RecommendedProduct,
  RelatedProduct,
} from '../dto/EngagementDTO.js';
import type { FrequentlyBoughtTogetherProduct } from '../../domain/entities/EngagementTypes.js';
import {
  assertValidUuid,
  sanitizeUuidList,
} from '../../domain/entities/EngagementTypes.js';

export const createGetRelatedProducts =
  (repo: EngagementRepository) =>
  async (productId: string, limit = 8): Promise<RelatedProduct[]> => {
    const validProductId = assertValidUuid(productId, 'productId');
    const safeLimit = Math.max(1, Math.min(24, Number(limit) || 8));
    return repo.getRelatedProducts(validProductId, safeLimit);
  };

export const createGetFrequentlyBoughtTogether =
  (repo: EngagementRepository) =>
  async (productId: string, limit = 4): Promise<FrequentlyBoughtTogetherProduct[]> => {
    const validProductId = assertValidUuid(productId, 'productId');
    const safeLimit = Math.max(1, Math.min(8, Number(limit) || 4));
    return repo.getFrequentlyBoughtTogether(validProductId, safeLimit);
  };

export const createGetProductRecommendations =
  (repo: EngagementRepository) =>
  async (query: GetRecommendationsQueryDTO): Promise<RecommendedProduct[]> => {
    const safeLimit = Math.max(1, Math.min(24, Number(query.limit) || 12));
    const recentProductIds = sanitizeUuidList(query.recentProductIds, 20);
    const excludeProductIds = sanitizeUuidList(query.excludeProductIds, 20);

    return repo.getRecommendedProducts({
      userId: query.userId || null,
      recentProductIds,
      excludeProductIds,
      limit: safeLimit,
    });
  };
