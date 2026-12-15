import type { InventoryRepository } from '../ports/InventoryRepository.js';
import type {
  ReconcileInventoryInputDTO,
  ReconcileInventoryResultDTO,
} from '../dto/InventoryDTO.js';
import { UnauthorizedError, ForbiddenError } from '../../../../shared/errors/DomainErrors.js';

export interface RunInventoryReconciliationDependencies {
  inventoryRepository: InventoryRepository;
}

export const createRunInventoryReconciliation =
  ({ inventoryRepository }: RunInventoryReconciliationDependencies) =>
  async (
    input: ReconcileInventoryInputDTO & { actorRole: string },
  ): Promise<ReconcileInventoryResultDTO> => {
    if (!input.actorId) {
      throw new UnauthorizedError('Authentication required');
    }

    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only platform administrators can run inventory reconciliation');
    }

    return inventoryRepository.reconcileInventoryAtomically({
      productId: input.productId?.trim() || undefined,
      autoRepair: Boolean(input.autoRepair),
      actorId: input.actorId,
    });
  };
