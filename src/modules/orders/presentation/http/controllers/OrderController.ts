import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { CreateOrderUseCase } from '../../../application/use-cases/CreateOrder.js';
import type { GetOrderByIdUseCase } from '../../../application/use-cases/GetOrderById.js';
import type { GetOrdersByUserUseCase } from '../../../application/use-cases/GetOrdersByUser.js';
import type { CancelOrderUseCase } from '../../../application/use-cases/CancelOrder.js';
import type { CancelSellerOrderUseCase } from '../../../application/use-cases/CancelSellerOrder.js';
import type { GetOrderStatusUseCase } from '../../../application/use-cases/GetOrderStatus.js';
import type { GetSellerOrdersUseCase } from '../../../application/use-cases/GetSellerOrders.js';
import type { UpdateOrderStatusUseCase } from '../../../application/use-cases/UpdateOrderStatus.js';
import type { ReorderOrderUseCase } from '../../../application/use-cases/ReorderOrder.js';
import type { GetOrderInvoiceUseCase, InvoiceFormat } from '../../../application/use-cases/GetOrderInvoice.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

export interface OrderControllerDependencies {
  createOrder: CreateOrderUseCase;
  getOrderById: GetOrderByIdUseCase;
  getOrdersByUser: GetOrdersByUserUseCase;
  cancelOrder: CancelOrderUseCase;
  cancelSellerOrder?: CancelSellerOrderUseCase;
  getOrderStatus: GetOrderStatusUseCase;
  getSellerOrders: GetSellerOrdersUseCase;
  updateOrderStatus: UpdateOrderStatusUseCase;
  reorderOrder: ReorderOrderUseCase;
  getOrderInvoice: GetOrderInvoiceUseCase;
}

export interface OrderController {
  createOrder(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getOrderById(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getMyOrders(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  cancelOrder(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  cancelSellerOrder?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getOrderStatus(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getSellerOrders(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateSellerOrderStatus(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  reorderOrder(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getOrderInvoice(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createOrderController = ({
  createOrder,
  getOrderById,
  getOrdersByUser,
  cancelOrder,
  cancelSellerOrder,
  getOrderStatus,
  getSellerOrders,
  updateOrderStatus,
  reorderOrder,
  getOrderInvoice,
}: OrderControllerDependencies): OrderController => {
  return {
    async createOrder(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const idempotencyKey = (req.headers['idempotency-key'] || req.headers['Idempotency-Key']) as string;
        const {
          shippingAddressId,
          notes,
          paymentMethod,
          buyerGstin,
          buyerBusinessName,
          couponCode,
          redeemLoyaltyPoints,
          loyaltyPoints,
        } = req.body;

        const order = await createOrder({
          userId,
          shippingAddressId,
          idempotencyKey,
          paymentMethod,
          notes,
          buyerGstin,
          buyerBusinessName,
          couponCode,
          redeemLoyaltyPoints: Boolean(redeemLoyaltyPoints),
          ...(loyaltyPoints !== undefined && loyaltyPoints !== null
            ? { loyaltyPoints: Number(loyaltyPoints) }
            : {}),
        });

        const statusCode = order.isIdempotentReplay ? 200 : 201;
        const message = order.isIdempotentReplay
          ? 'Order retrieved (idempotent replay)'
          : 'Order placed successfully';

        res.status(statusCode).json({
          success: true,
          message,
          data: order,
        });
      } catch (error) {
        next(error);
      }
    },

    async getOrderById(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        const role = req.user?.role || 'user';
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { orderId } = req.params;
        const order = await getOrderById({
          orderId,
          requestingUser: { id: userId, role },
        });

        res.status(200).json({
          success: true,
          data: order,
        });
      } catch (error) {
        next(error);
      }
    },

    async getMyOrders(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { page, limit, status, paymentStatus, search, startDate, endDate, sort } = req.query;
        const result = await getOrdersByUser({
          userId,
          page: page ? Number(page) : undefined,
          limit: limit ? Number(limit) : undefined,
          status: status ? String(status) : undefined,
          paymentStatus: paymentStatus ? String(paymentStatus) : undefined,
          search: search ? String(search) : undefined,
          startDate: startDate ? String(startDate) : undefined,
          endDate: endDate ? String(endDate) : undefined,
          sort: sort === 'asc' ? 'asc' : 'desc',
        });

        res.status(200).json({
          success: true,
          data: result.orders,
          pagination: {
            total: result.total,
            page: result.page,
            limit: result.limit,
            totalPages: result.totalPages,
          },
        });
      } catch (error) {
        next(error);
      }
    },

    async cancelOrder(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        const userRole = req.user?.role || 'user';
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { orderId } = req.params;
        const { reason } = req.body;

        const updatedOrder = await cancelOrder({
          orderId,
          userId,
          userRole,
          reason,
        });

        res.status(200).json({
          success: true,
          message: 'Order cancelled successfully',
          data: updatedOrder,
        });
      } catch (error) {
        next(error);
      }
    },

    async cancelSellerOrder(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!cancelSellerOrder) {
          throw new UnauthorizedError('Package cancellation is not enabled');
        }
        const userId = req.user?.id;
        const userRole = req.user?.role || 'user';
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { orderId, sellerOrderId } = req.params;
        const { reason } = req.body || {};

        const result = await cancelSellerOrder({
          orderId,
          sellerOrderId,
          userId,
          userRole,
          reason,
        });

        res.status(200).json({
          success: true,
          message: 'Package cancelled successfully',
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async getOrderStatus(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        const role = req.user?.role || 'user';
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { orderId } = req.params;
        const { sellerOrderId } = req.query;
        const statusSummary = await getOrderStatus({
          orderId,
          sellerOrderId: sellerOrderId ? String(sellerOrderId) : undefined,
          requestingUser: { id: userId, role },
        });

        res.status(200).json({
          success: true,
          data: statusSummary,
        });
      } catch (error) {
        next(error);
      }
    },

    async getSellerOrders(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const sellerId = req.user?.id;
        if (!sellerId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { page, limit, status, shopId, search, startDate, endDate } = req.query;
        const result = await getSellerOrders({
          sellerId,
          userRole: req.user?.role,
          page: page ? Number(page) : undefined,
          limit: limit ? Number(limit) : undefined,
          status: status ? String(status) : undefined,
          shopId: shopId ? String(shopId) : undefined,
          search: search ? String(search) : undefined,
          startDate: startDate ? String(startDate) : undefined,
          endDate: endDate ? String(endDate) : undefined,
        });

        res.status(200).json({
          success: true,
          data: result.sellerOrders,
          pagination: {
            total: result.total,
            page: result.page,
            limit: result.limit,
            totalPages: result.totalPages,
          },
          meta: {
            pendingCount: result.pendingCount ?? 0,
          },
        });
      } catch (error) {
        next(error);
      }
    },

    async updateSellerOrderStatus(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        const userRole = req.user?.role || 'shopkeeper';
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { sellerOrderId } = req.params;
        const { status, reason } = req.body;

        const updatedSellerOrder = await updateOrderStatus({
          sellerOrderId,
          newStatus: status,
          userId,
          userRole,
          reason,
        });

        res.status(200).json({
          success: true,
          message: 'Seller order status updated successfully',
          data: updatedSellerOrder,
        });
      } catch (error) {
        next(error);
      }
    },

    async reorderOrder(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        const userRole = req.user?.role || 'user';
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { orderId } = req.params;
        const result = await reorderOrder({
          orderId,
          userId,
          userRole,
        });

        res.status(200).json({
          success: true,
          message: result.message,
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async getOrderInvoice(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        const role = req.user?.role || 'user';
        if (!userId) {
          throw new UnauthorizedError('Authentication required');
        }

        const { orderId } = req.params;
        const format = (req.query.format ? String(req.query.format).toLowerCase() : 'pdf') as InvoiceFormat;
        const result = await getOrderInvoice({
          orderId,
          format,
          requestingUser: { id: userId, role },
        });

        if (format === 'json') {
          res.status(200).json({
            success: true,
            data: result.invoice,
          });
          return;
        }

        if (format === 'html' && result.htmlContent) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.status(200).send(result.htmlContent);
          return;
        }

        const fileName = `Invoice-${result.invoice.orderNumber}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.status(200).send(result.pdfBuffer);
      } catch (error) {
        next(error);
      }
    },
  };
};
