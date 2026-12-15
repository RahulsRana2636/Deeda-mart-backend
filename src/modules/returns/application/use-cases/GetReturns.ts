import type { ReturnRepository } from '../ports/ReturnRepository.js';
import type {
  ListReturnsQueryDTO,
  PaginatedReturnsDTO,
  ReturnRequestDTO,
} from '../dto/ReturnDTO.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';

export const createGetReturns = (returnRepository: ReturnRepository) => ({
  async getCustomerReturns(
    customerId: string,
    query: Omit<ListReturnsQueryDTO, 'userId' | 'sellerId'>,
  ): Promise<PaginatedReturnsDTO> {
    if (!customerId) throw new UnauthorizedError('Authentication required.');
    return returnRepository.listReturns({ ...query, userId: customerId });
  },

  async getSellerReturns(
    sellerId: string,
    actorRole: string,
    query: Omit<ListReturnsQueryDTO, 'userId' | 'sellerId'>,
  ): Promise<PaginatedReturnsDTO> {
    if (!sellerId) throw new UnauthorizedError('Authentication required.');
    if (actorRole !== 'shopkeeper' && actorRole !== 'admin') {
      throw new ForbiddenError('Only sellers and admins can access seller returns.');
    }
    return returnRepository.listReturns({
      ...query,
      ...(actorRole === 'admin' ? {} : { sellerId }),
    });
  },

  async getAdminReturns(
    actorRole: string,
    query: ListReturnsQueryDTO,
  ): Promise<PaginatedReturnsDTO> {
    if (actorRole !== 'admin') {
      throw new ForbiddenError('Admin privileges required.');
    }
    return returnRepository.listReturns(query);
  },

  async getReturnById(
    returnId: string,
    actorId: string,
    actorRole: string,
  ): Promise<ReturnRequestDTO> {
    if (!actorId) throw new UnauthorizedError('Authentication required.');
    const found = await returnRepository.findById(returnId);
    if (!found) {
      throw new NotFoundError(`Return request ${returnId} not found.`);
    }
    if (
      actorRole !== 'admin' &&
      found.customerId !== actorId &&
      found.sellerId !== actorId
    ) {
      throw new ForbiddenError('You do not have permission to view this return request.');
    }
    return found;
  },
});

export type GetReturnsUseCase = ReturnType<typeof createGetReturns>;
