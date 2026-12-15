import type {
  OrderDTO,
  SellerOrderDTO,
  PaginatedOrdersDTO,
  PaginatedSellerOrdersDTO,
  OrderStatusHistoryDTO,
} from '../dto/OrderDTO.js';
import type { CancelOrderInputDTO, UpdateOrderStatusInputDTO } from '../dto/OrderActionDTO.js';

export interface CreateOrderAtomicParams {
  userId: string;
  shippingAddressId: string;
  idempotencyKey: string;
  idempotencyHash: string;
  paymentMethod?: string;
  notes?: string;
  reservationTtlSeconds?: number;
  buyerGstin?: string;
  buyerBusinessName?: string;
  couponCode?: string;
  redeemLoyaltyPoints?: boolean;
  loyaltyPoints?: number;
}

export interface FindOrdersByCustomerParams {
  userId: string;
  page: number;
  limit: number;
  status?: string;
  paymentStatus?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  sort?: 'asc' | 'desc';
}

export interface ReorderProductSnapshot {
  id: string;
  name: string;
  availability: string;
  quantity: number;
  price: number;
  discountPrice?: number | null;
}

export interface FindSellerOrdersParams {
  sellerId: string;
  includeAllSellers?: boolean;
  page: number;
  limit: number;
  status?: string;
  shopId?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}

export interface FindAllOrdersForAdminParams {
  page: number;
  limit: number;
  status?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}

export interface OrderRepository {
  createOrderAtomically(params: CreateOrderAtomicParams): Promise<OrderDTO>;
  findById(orderId: string): Promise<OrderDTO | null>;
  findByUserId(userId: string): Promise<OrderDTO[]>;
  findOrdersByCustomer(params: FindOrdersByCustomerParams): Promise<PaginatedOrdersDTO>;
  findAllOrdersForAdmin?(params: FindAllOrdersForAdminParams): Promise<PaginatedOrdersDTO>;
  findSellerOrders(params: FindSellerOrdersParams): Promise<PaginatedSellerOrdersDTO>;
  findStatusHistoryByOrderId(orderId: string): Promise<OrderStatusHistoryDTO[]>;
  adminOverrideOrderStatus?(params: {
    orderId: string;
    actorId: string;
    newStatus: string;
    reason: string;
  }): Promise<OrderDTO>;
  findReorderProductsByIds?(productIds: string[]): Promise<ReorderProductSnapshot[]>;
  cancelOrderAtomically(params: CancelOrderInputDTO): Promise<OrderDTO>;
  cancelSellerOrderAtomically?(params: {
    orderId: string;
    sellerOrderId: string;
    userId: string;
    userRole: string;
    reason?: string;
  }): Promise<{
    success: boolean;
    orderId: string;
    sellerOrderId: string;
    sellerOrderStatus: string;
    parentOrderStatus: string;
    paymentStatus: string;
    cancelledAmount: number;
    isFullOrderCancelled: boolean;
  }>;
  updateSellerOrderStatusAtomically(params: UpdateOrderStatusInputDTO): Promise<SellerOrderDTO>;
}
