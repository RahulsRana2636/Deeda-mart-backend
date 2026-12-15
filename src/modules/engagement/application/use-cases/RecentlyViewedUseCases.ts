import type { EngagementRepository } from '../ports/EngagementRepository.js';
import type {
  MergeGuestViewsDTO,
  RecentlyViewedItem,
  RecordProductViewDTO,
} from '../dto/EngagementDTO.js';
import type { EngagementProductSnapshot } from '../../domain/entities/EngagementTypes.js';
import {
  assertValidUuid,
  isValidUuid,
  sanitizeUuidList,
} from '../../domain/entities/EngagementTypes.js';
import {
  NotFoundError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';

export const createRecordProductView =
  (repo: EngagementRepository) =>
  async (input: RecordProductViewDTO): Promise<{ recorded: boolean }> => {
    if (!input.userId) throw new UnauthorizedError('Authentication required');
    const productId = assertValidUuid(input.productId, 'productId');

    const product = await repo.findActiveProductSnapshot(productId);
    if (!product) {
      throw new NotFoundError('Product not found');
    }

    await repo.recordProductView(input.userId, productId, 30);
    return { recorded: true };
  };

export const createGetRecentlyViewed =
  (repo: EngagementRepository) =>
  async (userId: string, limit = 16): Promise<RecentlyViewedItem[]> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    const safeLimit = Math.max(1, Math.min(30, Number(limit) || 16));
    return repo.getRecentlyViewed(userId, safeLimit);
  };

export const createMergeGuestRecentlyViewed =
  (repo: EngagementRepository) =>
  async (input: MergeGuestViewsDTO): Promise<RecentlyViewedItem[]> => {
    if (!input.userId) throw new UnauthorizedError('Authentication required');

    const entries = Array.isArray(input.items)
      ? input.items
          .filter((item) => isValidUuid(item?.productId))
          .slice(0, 20)
          .map((item) => ({
            productId: item.productId.trim(),
            viewedAt: item.viewedAt,
          }))
      : [];

    if (entries.length > 0) {
      await repo.mergeGuestProductViews(input.userId, entries, 30);
    }

    return repo.getRecentlyViewed(input.userId, 16);
  };

export const createRemoveRecentlyViewedItem =
  (repo: EngagementRepository) =>
  async (userId: string, productId: string): Promise<{ removed: boolean }> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    const validProductId = assertValidUuid(productId, 'productId');
    const removed = await repo.removeRecentlyViewedItem(userId, validProductId);
    return { removed };
  };

export const createClearRecentlyViewed =
  (repo: EngagementRepository) =>
  async (userId: string): Promise<{ cleared: boolean }> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    await repo.clearRecentlyViewed(userId);
    return { cleared: true };
  };

export const createHydrateGuestRecentlyViewed =
  (repo: EngagementRepository) =>
  async (productIds: unknown): Promise<EngagementProductSnapshot[]> => {
    const validIds = sanitizeUuidList(productIds, 20);
    if (validIds.length === 0) return [];
    const snapshots = await repo.findActiveProductSnapshotsByIds(validIds);
    const byId = new Map(snapshots.map((item) => [item.id, item]));
    return validIds
      .map((id) => byId.get(id))
      .filter((item): item is EngagementProductSnapshot => Boolean(item));
  };
