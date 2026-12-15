// Public exports for Orders Module
export type { Order, OrderStatus, PaymentStatus, OrderPaymentMethod, OrderAddressSnapshot } from './domain/entities/Order.js';
export type { SellerOrder, SellerOrderStatus } from './domain/entities/SellerOrder.js';
export type { OrderItem } from './domain/entities/OrderItem.js';
export type { OrderStatusHistory } from './domain/entities/OrderStatusHistory.js';

export type {
  OrderDTO,
  SellerOrderDTO,
  OrderItemDTO,
  ShopPublicSummaryDTO,
  OrderPaymentDetailsDTO,
  PaginatedOrdersDTO,
  PaginatedSellerOrdersDTO,
  OrderStatusHistoryDTO,
  OrderStatusSummaryDTO,
} from './application/dto/OrderDTO.js';
export type {
  ReorderOrderInputDTO,
  ReorderOrderOutputDTO,
  ReorderAddedItemDTO,
  ReorderAdjustedItemDTO,
  ReorderSkippedItemDTO,
} from './application/dto/ReorderOrderDTO.js';
export type { CreateOrderRequestDTO, CreateOrderInputDTO } from './application/dto/CreateOrderDTO.js';
export type { GetCustomerOrdersInputDTO, GetSellerOrdersInputDTO } from './application/dto/GetOrdersDTO.js';
export type { CancelOrderInputDTO, UpdateOrderStatusInputDTO } from './application/dto/OrderActionDTO.js';
export type {
  OrderRepository,
  CreateOrderAtomicParams,
  FindOrdersByCustomerParams,
  FindSellerOrdersParams,
  ReorderProductSnapshot,
} from './application/ports/OrderRepository.js';

export { createCreateOrder, type CreateOrderUseCase } from './application/use-cases/CreateOrder.js';
export { createGetOrderById, type GetOrderByIdUseCase } from './application/use-cases/GetOrderById.js';
export { createGetOrdersByUser, type GetOrdersByUserUseCase } from './application/use-cases/GetOrdersByUser.js';
export { createCancelOrder, type CancelOrderUseCase } from './application/use-cases/CancelOrder.js';
export { createCancelSellerOrder, type CancelSellerOrderUseCase } from './application/use-cases/CancelSellerOrder.js';
export { createGetOrderStatus, type GetOrderStatusUseCase } from './application/use-cases/GetOrderStatus.js';
export { createGetSellerOrders, type GetSellerOrdersUseCase } from './application/use-cases/GetSellerOrders.js';
export { createUpdateOrderStatus, type UpdateOrderStatusUseCase } from './application/use-cases/UpdateOrderStatus.js';
export { createReorderOrder, type ReorderOrderUseCase } from './application/use-cases/ReorderOrder.js';
export { createGetOrderInvoice, type GetOrderInvoiceUseCase, type InvoiceFormat } from './application/use-cases/GetOrderInvoice.js';
export { InvoiceService, type OrderInvoiceDTO } from './application/services/InvoiceService.js';

export { createSupabaseOrderRepository } from './infrastructure/persistence/SupabaseOrderRepository.js';
export { OrderMapper } from './infrastructure/mappers/OrderMapper.js';

export { createOrderController, type OrderController } from './presentation/http/controllers/OrderController.js';
export { createOrderRouter } from './presentation/http/routes/order.routes.js';
