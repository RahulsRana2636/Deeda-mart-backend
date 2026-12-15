import type { InventoryRepository } from '../ports/InventoryRepository.js';
import type { ExpireReservationsResultDTO } from '../dto/InventoryDTO.js';
import { UnauthorizedError, ForbiddenError } from '../../../../shared/errors/DomainErrors.js';

export interface ExpireReservationsDependencies {
  inventoryRepository: InventoryRepository;
}

export const createExpireReservations =
  ({ inventoryRepository }: ExpireReservationsDependencies) =>
  async (input: {
    actorId: string;
    actorRole: string;
    batchLimit?: number;
  }): Promise<ExpireReservationsResultDTO> => {
    if (!input.actorId) {
      throw new UnauthorizedError('Authentication required');
    }

    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only platform administrators can trigger reservation expiry');
    }

    return inventoryRepository.expireReservationsAtomically(input.batchLimit ?? 100);
  };
