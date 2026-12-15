import type { OrderRepository } from '../ports/OrderRepository.js';
import type { PaginatedSellerOrdersDTO } from '../dto/OrderDTO.js';
import type { GetSellerOrdersInputDTO } from '../dto/GetOrdersDTO.js';
import { UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetSellerOrdersDependencies {
  orderRepository: OrderRepository;
}

export type GetSellerOrdersUseCase = (input: GetSellerOrdersInputDTO) => Promise<PaginatedSellerOrdersDTO>;

export const createGetSellerOrders = ({
  orderRepository,
}: GetSellerOrdersDependencies): GetSellerOrdersUseCase => {
  return async (input: GetSellerOrdersInputDTO): Promise<PaginatedSellerOrdersDTO> => {
    if (!input.sellerId || input.sellerId.trim() === '') {
      throw new UnauthorizedError('Authentication required to retrieve seller orders');
    }

    const page = Math.max(1, Number(input.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(input.limit) || 10));

    return await orderRepository.findSellerOrders({
      sellerId: input.sellerId.trim(),
      includeAllSellers: input.userRole === 'admin',
      page,
      limit,
      status: input.status?.trim() || undefined,
      shopId: input.shopId?.trim() || undefined,
      search: input.search?.trim() || undefined,
      startDate: input.startDate?.trim() || undefined,
      endDate: input.endDate?.trim() || undefined,
    });
  };
};
