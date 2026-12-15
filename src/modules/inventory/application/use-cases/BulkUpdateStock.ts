import type { InventoryRepository } from '../ports/InventoryRepository.js';
import type { BulkAdjustStockInputDTO, BulkAdjustStockResultDTO } from '../dto/InventoryDTO.js';
import type { InventoryAlertService } from '../services/InventoryAlertService.js';
import { validateBulkAdjustmentInput } from '../../domain/entities/InventoryMovement.js';
import {
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
} from '../../../../shared/errors/DomainErrors.js';

export interface BulkUpdateStockDependencies {
  inventoryRepository: InventoryRepository;
  inventoryAlertService?: InventoryAlertService;
  onOutboxWakeup?: () => void;
}

export const createBulkUpdateStock =
  ({ inventoryRepository, inventoryAlertService, onOutboxWakeup }: BulkUpdateStockDependencies) =>
  async (input: BulkAdjustStockInputDTO): Promise<BulkAdjustStockResultDTO> => {
    if (!input.actorId) {
      throw new UnauthorizedError('Authentication required to perform bulk stock updates');
    }

    if (input.actorRole !== 'admin' && input.actorRole !== 'shopkeeper') {
      throw new ForbiddenError('Only admins and shopkeepers can perform bulk stock updates');
    }

    if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
      throw new ValidationError('Idempotency-Key (at least 8 characters) is required for bulk updates');
    }

    validateBulkAdjustmentInput(input.items);

    const result = await inventoryRepository.bulkAdjustStockAtomically({
      ...input,
      idempotencyKey: input.idempotencyKey.trim(),
      reason: input.reason?.trim() || 'bulk_update',
      notes: input.notes?.trim() || undefined,
    });

    if (!result.isIdempotentReplay && inventoryAlertService) {
      const lowStockIds = result.items
        .filter((item) => !item.isIdempotentReplay && item.crossedLowStock)
        .map((item) => item.productId);

      if (lowStockIds.length > 0) {
        await inventoryAlertService.evaluateProductsAndNotify(lowStockIds, { ignoreCooldown: true });
      }
    }

    if (!result.isIdempotentReplay && onOutboxWakeup) {
      onOutboxWakeup();
    }

    return result;
  };
