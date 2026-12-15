import type { InventoryRepository } from '../ports/InventoryRepository.js';
import type {
  InventoryReservationsQueryDTO,
  PaginatedReservationsDTO,
} from '../dto/InventoryDTO.js';
import { UnauthorizedError, ForbiddenError } from '../../../../shared/errors/DomainErrors.js';

export interface GetActiveReservationsDependencies {
  inventoryRepository: InventoryRepository;
}

export const createGetActiveReservations =
  ({ inventoryRepository }: GetActiveReservationsDependencies) =>
  async (query: InventoryReservationsQueryDTO): Promise<PaginatedReservationsDTO> => {
    if (!query.actorId) {
      throw new UnauthorizedError('Authentication required');
    }

    if (query.actorRole !== 'admin' && query.actorRole !== 'shopkeeper') {
      throw new ForbiddenError('Only admins and shopkeepers can view inventory reservations');
    }

    return inventoryRepository.getReservations({
      ...query,
      page: Math.max(1, query.page || 1),
      limit: Math.min(100, Math.max(1, query.limit || 25)),
    });
  };
