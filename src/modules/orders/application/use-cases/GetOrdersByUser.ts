import type { OrderRepository } from '../ports/OrderRepository.js';
import type { PaginatedOrdersDTO } from '../dto/OrderDTO.js';
import type { GetCustomerOrdersInputDTO } from '../dto/GetOrdersDTO.js';
import { UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetOrdersByUserDependencies {
  orderRepository: OrderRepository;
  expireStalePendingOrder?: (orderId: string, userId: string) => Promise<boolean>;
  stalePendingPaymentMs?: number;
}

const DEFAULT_STALE_PENDING_PAYMENT_MS = 120_000;

export type GetOrdersByUserUseCase = (input: GetCustomerOrdersInputDTO) => Promise<PaginatedOrdersDTO>;

export const createGetOrdersByUser = ({
  orderRepository,
  expireStalePendingOrder,
  stalePendingPaymentMs = DEFAULT_STALE_PENDING_PAYMENT_MS,
}: GetOrdersByUserDependencies): GetOrdersByUserUseCase => {
  return async (input: GetCustomerOrdersInputDTO): Promise<PaginatedOrdersDTO> => {
    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Authentication required to retrieve customer orders');
    }

    const userId = input.userId.trim();
    const page = Math.max(1, Number(input.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(input.limit) || 10));
    const sort: 'asc' | 'desc' = input.sort === 'asc' ? 'asc' : 'desc';

    const queryParams = {
      userId,
      page,
      limit,
      status: input.status?.trim() || undefined,
      paymentStatus: input.paymentStatus?.trim() || undefined,
      search: input.search?.trim() || undefined,
      startDate: input.startDate?.trim() || undefined,
      endDate: input.endDate?.trim() || undefined,
      sort,
    };

    const result = await orderRepository.findOrdersByCustomer(queryParams);

    if (expireStalePendingOrder) {
      const now = Date.now();
      const staleOrders = result.orders.filter(
        (o) =>
          o.status === 'pending_payment' &&
          o.paymentMethod &&
          o.paymentMethod.toLowerCase() !== 'cod' &&
          now - Date.parse(o.createdAt) >= stalePendingPaymentMs,
      );

      if (staleOrders.length > 0) {
        const results = await Promise.all(
          staleOrders.map((o) => expireStalePendingOrder(o.orderId, userId).catch(() => false)),
        );
        if (results.some(Boolean)) {
          return await orderRepository.findOrdersByCustomer(queryParams);
        }
      }
    }

    return result;
  };
};
