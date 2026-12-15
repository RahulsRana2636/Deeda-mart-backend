import type { InventoryRepository } from '../ports/InventoryRepository.js';
import type {
  InventoryOverviewQueryDTO,
  InventoryOverviewResponseDTO,
} from '../dto/InventoryDTO.js';
import { UnauthorizedError, ForbiddenError } from '../../../../shared/errors/DomainErrors.js';

export interface GetInventoryOverviewDependencies {
  inventoryRepository: InventoryRepository;
}

export const createGetInventoryOverview =
  ({ inventoryRepository }: GetInventoryOverviewDependencies) =>
  async (query: InventoryOverviewQueryDTO): Promise<InventoryOverviewResponseDTO> => {
    if (!query.actorId) {
      throw new UnauthorizedError('Authentication required');
    }

    if (query.actorRole !== 'admin' && query.actorRole !== 'shopkeeper') {
      throw new ForbiddenError('Only admins and shopkeepers can monitor inventory');
    }

    return inventoryRepository.getOverview({
      ...query,
      page: Math.max(1, query.page || 1),
      limit: Math.min(100, Math.max(1, query.limit || 20)),
    });
  };
