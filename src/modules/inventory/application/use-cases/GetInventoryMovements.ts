import type { InventoryRepository } from '../ports/InventoryRepository.js';
import type {
  InventoryMovementsQueryDTO,
  PaginatedMovementsDTO,
} from '../dto/InventoryDTO.js';
import { UnauthorizedError, ForbiddenError } from '../../../../shared/errors/DomainErrors.js';

export interface GetInventoryMovementsDependencies {
  inventoryRepository: InventoryRepository;
}

export const createGetInventoryMovements =
  ({ inventoryRepository }: GetInventoryMovementsDependencies) =>
  async (query: InventoryMovementsQueryDTO): Promise<PaginatedMovementsDTO> => {
    if (!query.actorId) {
      throw new UnauthorizedError('Authentication required');
    }

    if (query.actorRole !== 'admin' && query.actorRole !== 'shopkeeper') {
      throw new ForbiddenError('Only admins and shopkeepers can view inventory movements');
    }

    return inventoryRepository.getMovements({
      ...query,
      page: Math.max(1, query.page || 1),
      limit: Math.min(100, Math.max(1, query.limit || 25)),
    });
  };
