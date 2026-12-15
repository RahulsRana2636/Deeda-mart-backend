import type { OrderRepository } from '../../../orders/application/ports/OrderRepository.js';
import type { PaymentRepository } from '../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../ports/PaymentGatewayPort.js';
import type {
  ListRefundsQuery,
  PaginatedRefundsDTO,
  RefundAuditLogDTO,
  RefundChannel,
  RefundDTO,
  RefundRepository,
  SellerBalanceDTO,
  SellerLedgerEntryDTO,
} from '../ports/RefundRepository.js';
import type { ProcessOrderRefundUseCase } from './ProcessOrderRefund.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface RefundLifecycleDependencies {
  orderRepository: OrderRepository;
  paymentRepository: PaymentRepository;
  paymentGateway: PaymentGatewayPort;
  refundRepository: RefundRepository;
  processOrderRefund: ProcessOrderRefundUseCase;
  eventBus?: IEventBus;
}

export const createRefundLifecycleUseCases = ({
  orderRepository,
  paymentRepository,
  paymentGateway,
  refundRepository,
  processOrderRefund,
  eventBus,
}: RefundLifecycleDependencies) => {
  const finalizeConfirmedGatewayRefund = async (input: {
    refund: RefundDTO;
    gatewayRefundId: string;
    gatewayResponse?: Record<string, unknown>;
    actorId: string;
    actorRole: string;
    notes: string;
  }): Promise<RefundDTO> => {
    const { refund } = input;
    const fin = await refundRepository.finalizeRefundAtomically({
      refundId: refund.id,
      gatewayRefundId: input.gatewayRefundId,
      refundStatus: 'succeeded',
      restock: refund.restockApplied,
      actorId: input.actorId,
      actorRole: input.actorRole,
      notes: input.notes,
      gatewayResponse: input.gatewayResponse || {},
    });

    if (!fin.isIdempotentReplay) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
          orderId: refund.orderId,
          paymentId: refund.paymentId || undefined,
          refundId: input.gatewayRefundId,
          refundRecordId: refund.id,
          refundNumber: refund.refundNumber,
          amount: refund.approvedAmount,
          currency: refund.currency,
          reason: refund.reason,
          refundStatus: 'succeeded',
        }),
      );
    }

    return (await refundRepository.findRefundById(refund.id)) || refund;
  };

  return {
  /**
   * Customer-initiated refund request (for cancelled paid orders, undelivered paid orders,
   * or approved return requests).
   */
  async requestCustomerRefund(input: {
    customerId: string;
    orderId: string;
    sellerOrderId?: string;
    returnRequestId?: string;
    items?: Array<{ orderItemId: string; quantity: number }>;
    refundAmount?: number;
    refundChannel?: RefundChannel;
    payoutDestination?: Record<string, unknown>;
    reason: string;
    idempotencyKey?: string;
  }) {
    if (!input.customerId) {
      throw new UnauthorizedError('Authentication required.');
    }
    if (!input.orderId?.trim()) {
      throw new ValidationError('orderId is required.');
    }
    if (!input.reason?.trim()) {
      throw new ValidationError('A refund reason is required.');
    }

    const order = await orderRepository.findById(input.orderId.trim());
    if (!order) {
      throw new NotFoundError(`Order ${input.orderId} not found.`);
    }

    // Verify ownership via customer's order list / user check
    const customerOrders = await orderRepository.findByUserId(input.customerId);
    const ownsOrder = customerOrders.some((o) => o.orderId === order.orderId);
    if (!ownsOrder) {
      throw new ForbiddenError('You do not own this order.');
    }

    const isCod = (order.paymentMethod || '').toLowerCase() === 'cod';
    const isCancelledOrReturnedOrPaid =
      order.paymentStatus === 'paid' || order.paymentStatus === 'partially_refunded';

    if (!isCancelledOrReturnedOrPaid) {
      throw new ValidationError(
        `Order #${order.orderNumber} has payment status "${order.paymentStatus}" and is not eligible for a refund.`,
      );
    }

    const isPreShipmentCancelled =
      order.status === 'cancelled' || order.status === 'partially_cancelled';

    if (!isPreShipmentCancelled && !input.returnRequestId) {
      throw new ValidationError(
        'Delivered orders require an approved return request or dispute before issuing a refund.',
      );
    }

    return processOrderRefund({
      orderId: order.orderId,
      sellerOrderId: input.sellerOrderId,
      returnRequestId: input.returnRequestId,
      items: input.items,
      refundAmount: input.refundAmount,
      refundChannel: input.refundChannel,
      payoutDestination: input.payoutDestination,
      deferManualSettlement: isCod,
      restock: false,
      refundType: isPreShipmentCancelled ? 'cancellation_full' : 'return_partial',
      reason: input.reason.trim(),
      idempotencyKey: input.idempotencyKey,
      actorId: input.customerId,
      actorRole: 'customer',
    });
  },

  async getCustomerRefunds(
    customerId: string,
    query: Omit<ListRefundsQuery, 'customerId' | 'sellerId'>,
  ): Promise<PaginatedRefundsDTO> {
    if (!customerId) throw new UnauthorizedError('Authentication required.');
    return refundRepository.listRefunds({ ...query, customerId });
  },

  async getAdminRefunds(
    actorRole: string,
    query: ListRefundsQuery,
  ): Promise<PaginatedRefundsDTO> {
    if (actorRole !== 'admin') throw new ForbiddenError('Admin access required.');
    return refundRepository.listRefunds(query);
  },

  async getRefundById(
    refundId: string,
    actorId: string,
    actorRole: string,
  ): Promise<RefundDTO> {
    if (!actorId) throw new UnauthorizedError('Authentication required.');
    const refund = await refundRepository.findRefundById(refundId);
    if (!refund) throw new NotFoundError(`Refund ${refundId} not found.`);
    if (
      actorRole !== 'admin' &&
      refund.customerId !== actorId &&
      refund.sellerId !== actorId
    ) {
      throw new ForbiddenError('You do not have permission to view this refund.');
    }
    return refund;
  },

  async getRefundAuditLogs(
    actorRole: string,
    query: { refundId?: string; orderId?: string; page?: number; limit?: number },
  ): Promise<{
    logs: RefundAuditLogDTO[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    if (actorRole !== 'admin') throw new ForbiddenError('Admin access required.');
    return refundRepository.listAuditLogs(query);
  },

  async syncGatewayRefundStatus(input: {
    refundId: string;
    actorId: string;
    actorRole: string;
    notes?: string;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    const refund = await refundRepository.findRefundById(input.refundId);
    if (!refund) throw new NotFoundError(`Refund ${input.refundId} not found.`);

    if (
      input.actorRole !== 'admin' &&
      refund.customerId !== input.actorId &&
      refund.sellerId !== input.actorId
    ) {
      throw new ForbiddenError('You do not have permission to sync this refund.');
    }

    if (refund.status === 'succeeded') {
      return refund;
    }

    if (!refund.gatewayRefundId || !paymentGateway.fetchRefund) {
      return refund;
    }

    const gatewayRefund = await paymentGateway.fetchRefund(refund.gatewayRefundId);
    const normalizedGatewayStatus = (gatewayRefund.status || '').toLowerCase();

    if (normalizedGatewayStatus === 'processed' || normalizedGatewayStatus === 'succeeded') {
      return finalizeConfirmedGatewayRefund({
        refund,
        gatewayRefundId: gatewayRefund.gatewayRefundId,
        gatewayResponse: gatewayRefund.rawResponse,
        actorId: input.actorId,
        actorRole: input.actorRole,
        notes: input.notes?.trim() || 'Refund confirmed via gateway status sync',
      });
    }

    if (normalizedGatewayStatus === 'failed') {
      await refundRepository.markRefundExceptionAtomically({
        refundId: refund.id,
        failureCode: 'GATEWAY_REFUND_FAILED',
        failureMessage: 'Gateway reported refund failed during status sync',
        actorId: input.actorId,
        actorRole: input.actorRole,
      });

      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REFUND_EXCEPTION, {
          orderId: refund.orderId,
          paymentId: refund.paymentId || undefined,
          gatewayPaymentId: gatewayRefund.gatewayPaymentId || undefined,
          amount: refund.approvedAmount,
          currency: refund.currency,
          reason: `Refund ${refund.refundNumber} failed at gateway`,
        }),
      );
    }

    return refundRepository.findRefundById(refund.id);
  },

  async retryRefundException(input: {
    refundId: string;
    actorId: string;
    actorRole: string;
    notes?: string;
  }) {
    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only administrators can retry refund exceptions.');
    }
    const refund = await refundRepository.findRefundById(input.refundId);
    if (!refund) throw new NotFoundError(`Refund ${input.refundId} not found.`);
    if (refund.status === 'succeeded') {
      return refund;
    }
    if (
      refund.status !== 'exception' &&
      refund.status !== 'failed' &&
      refund.status !== 'processing' &&
      refund.status !== 'pending'
    ) {
      throw new ConflictError(`Refund in status "${refund.status}" cannot be retried.`);
    }

    if (refund.status === 'pending' && refund.gatewayRefundId && paymentGateway.fetchRefund) {
      const latest = await paymentGateway.fetchRefund(refund.gatewayRefundId);
      const latestStatus = (latest.status || '').toLowerCase();
      if (latestStatus === 'processed' || latestStatus === 'succeeded') {
        return finalizeConfirmedGatewayRefund({
          refund,
          gatewayRefundId: latest.gatewayRefundId,
          gatewayResponse: latest.rawResponse,
          actorId: input.actorId,
          actorRole: input.actorRole,
          notes: input.notes?.trim() || 'Confirmed processed on gateway sync',
        });
      }
      if (latestStatus === 'pending') {
        return refund;
      }
    }

    const payment = refund.paymentId
      ? await paymentRepository.findPaymentById(refund.paymentId)
      : await paymentRepository.findPaymentByOrderId(refund.orderId);

    if (!payment?.gatewayPaymentId || !paymentGateway.refundPayment) {
      throw new ValidationError('No online gateway payment ID found. Use manual UTR settlement instead.');
    }

    try {
      const gatewayRefund = await paymentGateway.refundPayment({
        gatewayPaymentId: payment.gatewayPaymentId,
        amount: refund.approvedAmount,
        notes: {
          orderId: refund.orderId,
          refundId: refund.id,
          retryCount: String(refund.retryCount + 1),
          reason: refund.reason,
        },
      });

      await refundRepository.finalizeRefundAtomically({
        refundId: refund.id,
        gatewayRefundId: gatewayRefund.gatewayRefundId,
        refundStatus: gatewayRefund.status === 'pending' ? 'pending' : 'succeeded',
        restock: false,
        actorId: input.actorId,
        actorRole: input.actorRole,
        notes: input.notes?.trim() || 'Admin retried gateway refund',
        gatewayResponse: gatewayRefund.rawResponse || {},
      });

      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
          orderId: refund.orderId,
          paymentId: payment.id,
          refundId: gatewayRefund.gatewayRefundId,
          amount: refund.approvedAmount,
          currency: refund.currency,
          reason: refund.reason,
          refundStatus: 'succeeded',
        }),
      );

      return refundRepository.findRefundById(refund.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Retry failed at gateway';
      await refundRepository.markRefundExceptionAtomically({
        refundId: refund.id,
        failureCode: 'ADMIN_RETRY_FAILED',
        failureMessage: msg,
        actorId: input.actorId,
        actorRole: input.actorRole,
      });
      throw err;
    }
  },

  async resolveManualRefund(input: {
    refundId: string;
    actorId: string;
    actorRole: string;
    manualPayoutReference: string;
    notes?: string;
    restock?: boolean;
  }) {
    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only administrators can manually settle refund exceptions.');
    }
    if (!input.manualPayoutReference?.trim()) {
      throw new ValidationError('A payout UTR / bank reference is required.');
    }

    const refund = await refundRepository.findRefundById(input.refundId);
    if (!refund) throw new NotFoundError(`Refund ${input.refundId} not found.`);
    if (refund.status === 'succeeded') {
      return refund;
    }

    await refundRepository.finalizeRefundAtomically({
      refundId: refund.id,
      manualPayoutReference: input.manualPayoutReference.trim(),
      refundStatus: 'succeeded',
      restock: Boolean(input.restock),
      actorId: input.actorId,
      actorRole: input.actorRole,
      notes: input.notes?.trim() || `Manual settlement UTR: ${input.manualPayoutReference.trim()}`,
    });

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
        orderId: refund.orderId,
        refundId: input.manualPayoutReference.trim(),
        amount: refund.approvedAmount,
        currency: refund.currency,
        reason: refund.reason,
        refundStatus: 'succeeded',
      }),
    );

    return refundRepository.findRefundById(refund.id);
  },

  async getSellerBalancesAndLedger(params: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    balances: SellerBalanceDTO[];
    ledger: SellerLedgerEntryDTO[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    if (!params.actorId) throw new UnauthorizedError('Authentication required.');
    if (params.actorRole !== 'shopkeeper' && params.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can view seller financial ledgers.');
    }
    return refundRepository.getSellerBalancesAndLedger({
      ...(params.actorRole === 'admin' ? {} : { sellerId: params.actorId }),
      shopId: params.shopId,
      page: params.page,
      limit: params.limit,
    });
  },
  };
};

export type RefundLifecycleUseCases = ReturnType<typeof createRefundLifecycleUseCases>;
