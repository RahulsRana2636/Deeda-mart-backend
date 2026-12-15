import type { EngagementRepository } from '../ports/EngagementRepository.js';
import type {
  ProductAlertStatusSummary,
  ProductAlertSubscription,
  SubscribeProductAlertDTO,
  UnsubscribeProductAlertDTO,
} from '../dto/EngagementDTO.js';
import {
  assertValidUuid,
  validateAlertType,
  validateTargetPrice,
} from '../../domain/entities/EngagementTypes.js';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export const createSubscribeProductAlert =
  (repo: EngagementRepository) =>
  async (input: SubscribeProductAlertDTO): Promise<ProductAlertSubscription> => {
    if (!input.userId) throw new UnauthorizedError('Authentication required');
    const productId = assertValidUuid(input.productId, 'productId');
    const alertType = validateAlertType(input.alertType);

    const product = await repo.findActiveProductSnapshot(productId);
    if (!product) {
      throw new NotFoundError('Product not found or unavailable');
    }

    if (alertType === 'back_in_stock') {
      const isOutOfStock =
        product.availability === 'Out of Stock' || product.available_quantity <= 0;
      if (!isOutOfStock) {
        throw new ValidationError(
          'This product is already in stock. Back-in-stock alerts are only for out-of-stock items.',
        );
      }

      return repo.upsertProductAlertSubscription({
        userId: input.userId,
        productId,
        alertType: 'back_in_stock',
        targetPrice: null,
        baselinePrice: product.effectivePrice,
      });
    }

    const validatedTargetPrice = validateTargetPrice(
      input.targetPrice,
      product.effectivePrice,
    );

    return repo.upsertProductAlertSubscription({
      userId: input.userId,
      productId,
      alertType: 'price_drop',
      targetPrice: validatedTargetPrice,
      baselinePrice: product.effectivePrice,
    });
  };

export const createUnsubscribeProductAlert =
  (repo: EngagementRepository) =>
  async (input: UnsubscribeProductAlertDTO): Promise<{ cancelled: boolean }> => {
    if (!input.userId) throw new UnauthorizedError('Authentication required');
    const productId = assertValidUuid(input.productId, 'productId');
    const alertType = validateAlertType(input.alertType);

    const cancelled = await repo.cancelProductAlertSubscription(
      input.userId,
      productId,
      alertType,
    );
    return { cancelled };
  };

export const createGetMyProductAlerts =
  (repo: EngagementRepository) =>
  async (userId: string): Promise<ProductAlertSubscription[]> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    return repo.getUserAlertSubscriptions(userId);
  };

export const createGetProductAlertStatus =
  (repo: EngagementRepository) =>
  async (userId: string, productId: string): Promise<ProductAlertStatusSummary> => {
    if (!userId) throw new UnauthorizedError('Authentication required');
    const validProductId = assertValidUuid(productId, 'productId');
    return repo.getProductAlertStatus(userId, validProductId);
  };
