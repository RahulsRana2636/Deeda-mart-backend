import type { EngagementRepository } from '../ports/EngagementRepository.js';
import type {
  AddToWishlistDTO,
  ToggleWishlistDTO,
  ToggleWishlistResultDTO,
  UpdateWishlistPreferencesDTO,
  WishlistItem,
} from '../dto/EngagementDTO.js';
import { assertValidUuid } from '../../domain/entities/EngagementTypes.js';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export const createGetWishlist =
  (repo: EngagementRepository) =>
  async (userId: string): Promise<WishlistItem[]> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    return repo.getWishlistByUser(userId);
  };

export const createGetWishlistIds =
  (repo: EngagementRepository) =>
  async (userId: string): Promise<string[]> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    return repo.getWishlistProductIds(userId);
  };

export const createAddToWishlist =
  (repo: EngagementRepository) =>
  async (input: AddToWishlistDTO): Promise<WishlistItem> => {
    if (!input.userId) throw new UnauthorizedError('Authentication required');
    const productId = assertValidUuid(input.productId, 'productId');

    const product = await repo.findActiveProductSnapshot(productId);
    if (!product) {
      throw new NotFoundError('Product not found or unavailable');
    }

    return repo.upsertWishlistItem({
      userId: input.userId,
      productId,
      addedPrice: product.effectivePrice,
      notifyPriceDrop: input.notifyPriceDrop ?? true,
      notifyBackInStock: input.notifyBackInStock ?? false,
    });
  };

export const createToggleWishlist =
  (repo: EngagementRepository) =>
  async (input: ToggleWishlistDTO): Promise<ToggleWishlistResultDTO> => {
    if (!input.userId) throw new UnauthorizedError('Authentication required');
    const productId = assertValidUuid(input.productId, 'productId');

    const existing = await repo.findWishlistItem(input.userId, productId);
    if (existing) {
      await repo.removeWishlistItem(input.userId, productId);
      return { wishlisted: false, item: null };
    }

    const product = await repo.findActiveProductSnapshot(productId);
    if (!product) {
      throw new NotFoundError('Product not found or unavailable');
    }

    const item = await repo.upsertWishlistItem({
      userId: input.userId,
      productId,
      addedPrice: product.effectivePrice,
      notifyPriceDrop: true,
      notifyBackInStock: false,
    });

    return { wishlisted: true, item };
  };

export const createUpdateWishlistPreferences =
  (repo: EngagementRepository) =>
  async (input: UpdateWishlistPreferencesDTO): Promise<WishlistItem> => {
    if (!input.userId) throw new UnauthorizedError('Authentication required');
    const productId = assertValidUuid(input.productId, 'productId');

    if (input.notifyPriceDrop === undefined && input.notifyBackInStock === undefined) {
      throw new ValidationError('At least one notification preference must be specified');
    }

    const updated = await repo.updateWishlistPreferences({
      userId: input.userId,
      productId,
      notifyPriceDrop: input.notifyPriceDrop,
      notifyBackInStock: input.notifyBackInStock,
    });

    if (!updated) {
      throw new NotFoundError('Wishlist item not found');
    }
    return updated;
  };

export const createRemoveFromWishlist =
  (repo: EngagementRepository) =>
  async (userId: string, productId: string): Promise<{ removed: boolean }> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    const validProductId = assertValidUuid(productId, 'productId');
    const removed = await repo.removeWishlistItem(userId, validProductId);
    return { removed };
  };
