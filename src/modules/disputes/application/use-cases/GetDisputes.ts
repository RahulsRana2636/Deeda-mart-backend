import type { DisputeRepository } from '../ports/DisputeRepository.js';
import type { DisputeDTO, ListDisputesQueryDTO, PaginatedDisputesDTO } from '../dto/DisputeDTO.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';

export const createGetDisputes = (disputeRepository: DisputeRepository) => ({
  async getCustomerDisputes(
    customerId: string,
    query: Omit<ListDisputesQueryDTO, 'customerId' | 'sellerId' | 'includeInternalNotes'>,
  ): Promise<PaginatedDisputesDTO> {
    if (!customerId) throw new UnauthorizedError('Authentication required.');
    return disputeRepository.listDisputes({
      ...query,
      customerId,
      includeInternalNotes: false,
    });
  },

  async getSellerDisputes(
    sellerId: string,
    actorRole: string,
    query: Omit<ListDisputesQueryDTO, 'customerId' | 'sellerId' | 'includeInternalNotes'>,
  ): Promise<PaginatedDisputesDTO> {
    if (!sellerId) throw new UnauthorizedError('Authentication required.');
    if (actorRole !== 'shopkeeper' && actorRole !== 'admin') {
      throw new ForbiddenError('Only sellers and admins can view seller disputes.');
    }
    return disputeRepository.listDisputes({
      ...query,
      ...(actorRole === 'admin' ? {} : { sellerId }),
      includeInternalNotes: actorRole === 'admin',
    });
  },

  async getAdminDisputes(
    actorRole: string,
    query: ListDisputesQueryDTO,
  ): Promise<PaginatedDisputesDTO> {
    if (actorRole !== 'admin') {
      throw new ForbiddenError('Admin privileges required.');
    }
    return disputeRepository.listDisputes({
      ...query,
      includeInternalNotes: true,
    });
  },

  async getDisputeById(
    disputeId: string,
    actorId: string,
    actorRole: string,
  ): Promise<DisputeDTO> {
    if (!actorId) throw new UnauthorizedError('Authentication required.');
    const includeInternalNotes = actorRole === 'admin';
    const found = await disputeRepository.findById(disputeId, includeInternalNotes);
    if (!found) {
      throw new NotFoundError(`Dispute ${disputeId} not found.`);
    }
    if (
      actorRole !== 'admin' &&
      found.customerId !== actorId &&
      found.sellerId !== actorId
    ) {
      throw new ForbiddenError('You do not have permission to view this dispute.');
    }
    return found;
  },
});

export type GetDisputesUseCase = ReturnType<typeof createGetDisputes>;
