import type { InventoryRepository } from '../ports/InventoryRepository.js';
import type { AdjustStockInputDTO, AdjustStockResultDTO } from '../dto/InventoryDTO.js';
import type { InventoryAlertService } from '../services/InventoryAlertService.js';
import { validateAdjustmentInput } from '../../domain/entities/InventoryMovement.js';
import { UnauthorizedError, ForbiddenError } from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface AdjustProductStockDependencies {
  inventoryRepository: InventoryRepository;
  inventoryAlertService?: InventoryAlertService;
  eventBus?: IEventBus;
  onOutboxWakeup?: () => void;
}

export const createAdjustProductStock =
  ({ inventoryRepository, inventoryAlertService, eventBus, onOutboxWakeup }: AdjustProductStockDependencies) =>
  async (input: AdjustStockInputDTO): Promise<AdjustStockResultDTO> => {
    if (!input.actorId) {
      throw new UnauthorizedError('Authentication required to adjust stock');
    }

    if (input.actorRole !== 'admin' && input.actorRole !== 'shopkeeper' && input.actorRole !== 'system') {
      throw new ForbiddenError('Only admins and shopkeepers can adjust inventory');
    }

    validateAdjustmentInput({
      productId: input.productId,
      mode: input.mode,
      value: input.value,
      reason: input.reason,
      lowStockThreshold: input.lowStockThreshold,
    });

    const result = await inventoryRepository.adjustStockAtomically({
      ...input,
      productId: input.productId.trim(),
      reason: input.reason.trim(),
      notes: input.notes?.trim() || undefined,
      idempotencyKey: input.idempotencyKey?.trim() || undefined,
    });

    if (!result.isIdempotentReplay && result.crossedLowStock) {
      if (inventoryAlertService) {
        await inventoryAlertService.evaluateProductsAndNotify([result.productId], { ignoreCooldown: true });
      } else if (eventBus && result.ownerId) {
        eventBus.publishAsync(
          createDomainEvent(NOTIFICATION_EVENTS.LOW_STOCK, {
            productId: result.productId,
            productName: result.productName || 'Product',
            quantity: result.availableQuantity,
            threshold: result.lowStockThreshold,
            ownerId: result.ownerId,
            shopId: result.shopId ?? null,
          }),
        );
      }
    }

    if (!result.isIdempotentReplay && onOutboxWakeup) {
      onOutboxWakeup();
    }

    return result;
  };
