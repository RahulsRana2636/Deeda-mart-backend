import type { IEvent, IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import type {
  NotificationCategory,
  NotificationPriority,
} from '../../domain/entities/Notification.js';
import {
  NOTIFICATION_EVENTS,
  type LowStockPayload,
  type OrderCancelledPayload,
  type OrderDisputedPayload,
  type DisputeResolvedPayload,
  type ReplacementDispatchedPayload,
  type OrderPlacedPayload,
  type PasswordResetRequestedPayload,
  type SecurityAlertPayload,
  type PaymentFailedPayload,
  type PaymentSucceededPayload,
  type PlatformAlertPayload,
  type RefundEventPayload,
  type RefundExceptionPayload,
  type ReturnDecisionPayload,
  type ReturnRequestedPayload,
  type ReviewReminderPayload,
  type ReviewSubmittedPayload,
  type ReviewReportedPayload,
  type ReviewModeratedPayload,
  type ProductBackInStockPayload,
  type ProductPriceDropPayload,
  type SellerOrderStatusUpdatedPayload,
  type SettlementCompletedPayload,
  type SettlementRequestedPayload,
  type SettlementStatusUpdatedPayload,
  type ShipmentNotificationPayload,
  type ShopCreatedPayload,
  type ShopVerificationRequestedPayload,
  type ShopVerificationUpdatedPayload,
  type UserRegisteredPayload,
  type VerificationRequestedPayload,
  type WebhookFailedPayload,
} from '../../domain/events/NotificationEvents.js';
import type { NotificationDataResolverPort } from '../ports/NotificationDataResolverPort.js';
import type { NotificationOutboxRepository } from '../ports/NotificationOutboxRepository.js';
import type { SendNotificationEmailUseCase } from '../use-cases/SendNotificationEmail.js';
import type { SendNotificationUseCase } from '../use-cases/SendNotification.js';
import { renderEmailByTemplate } from '../../infrastructure/templates/templateRegistry.js';
import { formatCurrency } from '../../infrastructure/templates/shared/baseLayout.js';
import { logger } from '../../../../shared/logger/Logger.js';
import {
  SUPPORT_EVENTS,
  type SupportTicketAssignedPayload,
  type SupportTicketCreatedPayload,
  type SupportTicketEscalatedPayload,
  type SupportTicketRepliedPayload,
  type SupportTicketResolvedPayload,
  type SupportTicketStatusUpdatedPayload,
} from '../../../support/domain/events/SupportEvents.js';

export interface DocumentLifecycleHooks {
  onOrderPlaced?: (orderId: string) => Promise<void>;
  onPaymentSucceeded?: (params: {
    orderId: string;
    paymentId?: string;
    gatewayPaymentId?: string;
    amount?: number;
    paymentMethod?: string | null;
    paidAt?: string;
  }) => Promise<void>;
  onSellerStatusUpdated?: (params: {
    orderId: string;
    sellerOrderId: string;
    newStatus: string;
  }) => Promise<void>;
  onRefundCompleted?: (params: {
    orderId: string;
    refundRecordId?: string | null;
  }) => Promise<void>;
}

export interface NotificationOrchestratorDependencies {
  sendNotificationEmail: SendNotificationEmailUseCase;
  sendNotification?: SendNotificationUseCase;
  outboxRepository?: NotificationOutboxRepository;
  dataResolver: NotificationDataResolverPort;
  frontendUrl: string;
  lowStockThreshold?: number;
  documentHooks?: DocumentLifecycleHooks;
}

export interface NotificationOrchestrator {
  registerSubscribers(eventBus: IEventBus): Array<() => void>;
  processEvent(event: IEvent<any>): Promise<void>;
}

const toRecipientRole = (role?: string): RecipientRole => {
  if (role === 'shopkeeper') return 'shopkeeper';
  if (role === 'wholesaler') return 'wholesaler';
  if (role === 'admin') return 'admin';
  return 'customer';
};

const SELLER_STATUS_COPY: Record<
  string,
  { title: string; message: (orderNumber: string, shopName: string) => string; priority: NotificationPriority }
> = {
  accepted: {
    title: 'Seller Accepted Order',
    message: (orderNum, shopName) =>
      `${shopName} accepted your order #${orderNum} and is preparing it.`,
    priority: 'normal',
  },
  processing: {
    title: 'Order Being Processed',
    message: (orderNum, shopName) =>
      `${shopName} is currently processing your order #${orderNum}.`,
    priority: 'normal',
  },
  packed: {
    title: 'Order Packed',
    message: (orderNum, shopName) =>
      `Your order #${orderNum} from ${shopName} has been packed and is awaiting pickup.`,
    priority: 'normal',
  },
  ready_for_pickup: {
    title: 'Ready for Pickup',
    message: (orderNum, shopName) =>
      `Your order #${orderNum} from ${shopName} is ready for courier pickup.`,
    priority: 'normal',
  },
  shipped: {
    title: 'Order Shipped',
    message: (orderNum, shopName) =>
      `Your order #${orderNum} from ${shopName} has been shipped and is on the way.`,
    priority: 'normal',
  },
  out_for_delivery: {
    title: 'Out for Delivery',
    message: (orderNum, shopName) =>
      `Your order #${orderNum} from ${shopName} is out for delivery today!`,
    priority: 'high',
  },
  delivered: {
    title: 'Order Delivered',
    message: (orderNum, shopName) =>
      `Your order #${orderNum} from ${shopName} has been delivered.`,
    priority: 'normal',
  },
  rejected: {
    title: 'Order Rejected by Seller',
    message: (orderNum, shopName) =>
      `${shopName} could not fulfill your order #${orderNum}.`,
    priority: 'high',
  },
  cancelled: {
    title: 'Order Cancelled by Seller',
    message: (orderNum, shopName) =>
      `Your order #${orderNum} from ${shopName} was cancelled.`,
    priority: 'high',
  },
  returned: {
    title: 'Order Returned',
    message: (orderNum, shopName) =>
      `Your order #${orderNum} from ${shopName} has been marked as returned.`,
    priority: 'normal',
  },
};

export const createNotificationOrchestrator = ({
  sendNotificationEmail,
  sendNotification,
  outboxRepository,
  dataResolver,
  frontendUrl,
  lowStockThreshold = 5,
  documentHooks,
}: NotificationOrchestratorDependencies): NotificationOrchestrator => {
  const baseUrl = frontendUrl.replace(/\/+$/, '');

  const dispatchMultiChannel = async (params: {
    userId?: string | null;
    recipientEmail?: string | null;
    recipientRole: RecipientRole;
    category: NotificationCategory;
    eventName: string;
    title: string;
    message: string;
    priority?: NotificationPriority;
    actionUrl?: string | null;
    entityType?: string | null;
    entityId?: string | null;
    metadata?: Record<string, unknown>;
    templateName?: string;
    emailPayload?: Record<string, unknown>;
    forceEmail?: boolean;
    skipInApp?: boolean;
    idempotencyKey?: string;
    emailIdempotencyKey?: string;
    correlationId?: string;
  }) => {
    if (sendNotification) {
      await sendNotification({
        userId: params.userId ?? null,
        recipientRole: params.recipientRole,
        category: params.category,
        eventName: params.eventName,
        title: params.title,
        message: params.message,
        priority: params.priority,
        actionUrl: params.actionUrl ?? null,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
        metadata: params.metadata || {},
        idempotencyKey: params.idempotencyKey,
        correlationId: params.correlationId,
        skipInApp: params.skipInApp,
        email:
          params.templateName && params.recipientEmail
            ? {
                recipientEmail: params.recipientEmail,
                templateName: params.templateName,
                payload: params.emailPayload || {},
                idempotencyKey: params.emailIdempotencyKey ?? params.idempotencyKey,
                forceEmail: params.forceEmail,
              }
            : undefined,
      });
      return;
    }

    // Legacy fallback if only email transport is wired
    if (!params.recipientEmail || !params.templateName) return;
    const rendered = renderEmailByTemplate(params.templateName, params.emailPayload || {});
    await sendNotificationEmail({
      eventName: params.eventName,
      recipientEmail: params.recipientEmail,
      recipientRole: params.recipientRole,
      templateName: params.templateName,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      payload: params.emailPayload || {},
      idempotencyKey: params.emailIdempotencyKey ?? params.idempotencyKey,
      correlationId: params.correlationId,
    });
  };

  const resolveAdminRecipients = async (): Promise<
    Array<{ userId: string | null; email: string | null }>
  > => {
    const [adminUsers, adminEmails] = await Promise.all([
      typeof dataResolver.getAdminUsers === 'function'
        ? dataResolver.getAdminUsers().catch(() => [])
        : Promise.resolve([]),
      dataResolver.getAdminAlertEmails().catch(() => []),
    ]);

    const recipients: Array<{ userId: string | null; email: string | null }> = [];
    const seenEmails = new Set<string>();

    for (const admin of adminUsers) {
      if (admin.email) seenEmails.add(admin.email.toLowerCase());
      recipients.push({ userId: admin.userId, email: admin.email });
    }

    for (const email of adminEmails) {
      if (!seenEmails.has(email.toLowerCase())) {
        seenEmails.add(email.toLowerCase());
        recipients.push({ userId: null, email });
      }
    }

    return recipients;
  };

  const notifyLowStockProduct = async (product: {
    productId: string;
    productName: string;
    quantity: number;
    ownerId: string;
    threshold?: number;
  }) => {
    const threshold = product.threshold ?? lowStockThreshold;
    if (product.quantity > threshold) return;

    const owner = await dataResolver.getUserContactById(product.ownerId);
    const dayKey = new Date().toISOString().slice(0, 10);
    const inventoryUrl = `${baseUrl}/shopkeeper/products/edit/${product.productId}`;
    const payload = {
      sellerName: owner?.name || 'Seller',
      productName: product.productName,
      productId: product.productId,
      quantity: product.quantity,
      threshold,
      inventoryUrl,
    };

    await dispatchMultiChannel({
      userId: product.ownerId,
      recipientEmail: owner?.email,
      recipientRole: 'shopkeeper',
      category: 'inventory',
      eventName: NOTIFICATION_EVENTS.LOW_STOCK,
      title: `Low Stock Alert: ${product.productName}`,
      message: `Only ${product.quantity} unit(s) remaining (threshold: ${threshold}). Restock soon to avoid lost orders.`,
      priority: product.quantity <= 0 ? 'critical' : 'high',
      actionUrl: `/shopkeeper/products/edit/${product.productId}`,
      entityType: 'product',
      entityId: product.productId,
      metadata: {
        productName: product.productName,
        quantity: product.quantity,
        threshold,
      },
      templateName: 'shops/low-stock',
      emailPayload: payload,
      idempotencyKey: `low-stock:${product.productId}:${dayKey}`,
      correlationId: product.productId,
    });
  };

  const handleUserRegistered = async (event: IEvent<UserRegisteredPayload>) => {
    const p = event.payload;
    const role = toRecipientRole(p.role);
    const dashboardUrl =
      role === 'shopkeeper'
        ? `${baseUrl}/shopkeeper`
        : role === 'admin'
          ? `${baseUrl}/admin`
          : baseUrl;

    await dispatchMultiChannel({
      userId: p.userId,
      recipientEmail: p.email,
      recipientRole: role,
      category: 'account',
      eventName: NOTIFICATION_EVENTS.USER_REGISTERED,
      title: 'Welcome to Deeda-Mart!',
      message: `Hi ${p.name}, your Deeda-Mart account is active and ready.`,
      priority: 'low',
      actionUrl: role === 'shopkeeper' ? '/shopkeeper' : role === 'admin' ? '/admin' : '/',
      entityType: 'user',
      entityId: p.userId,
      templateName: 'auth/welcome',
      emailPayload: { name: p.name, role: p.role, dashboardUrl },
      forceEmail: true,
      idempotencyKey: `welcome:${p.userId}`,
      correlationId: p.userId,
    });
  };

  const handleVerificationRequested = async (
    event: IEvent<VerificationRequestedPayload>,
  ) => {
    const p = event.payload;
    await dispatchMultiChannel({
      recipientEmail: p.email,
      recipientRole: 'customer',
      category: 'account',
      eventName: NOTIFICATION_EVENTS.VERIFICATION_REQUESTED,
      title: 'Verify Your Email',
      message: 'Please verify your email address.',
      templateName: 'auth/verify-email',
      emailPayload: {
        name: p.name,
        verificationUrl: p.verificationUrl,
        expiresInMinutes: p.expiresInMinutes ?? 30,
      },
      forceEmail: true,
      correlationId: p.userId,
    });
  };

  const handlePasswordResetRequested = async (
    event: IEvent<PasswordResetRequestedPayload>,
  ) => {
    const p = event.payload;
    await dispatchMultiChannel({
      recipientEmail: p.email,
      recipientRole: 'customer',
      category: 'account',
      eventName: NOTIFICATION_EVENTS.PASSWORD_RESET_REQUESTED,
      title: 'Password Reset Requested',
      message: 'Follow the link in your email to reset your password.',
      templateName: 'auth/reset-password',
      emailPayload: {
        name: p.name,
        resetUrl: p.resetUrl,
        expiresInMinutes: p.expiresInMinutes ?? 15,
      },
      forceEmail: true,
      correlationId: p.userId,
    });
  };

  const handleSecurityAlert = async (event: IEvent<SecurityAlertPayload>) => {
    const p = event.payload;
    await dispatchMultiChannel({
      userId: p.userId,
      recipientEmail: p.email,
      recipientRole: 'customer',
      category: 'account',
      eventName: NOTIFICATION_EVENTS.SECURITY_ALERT,
      title: p.title,
      message: p.message,
      priority: p.severity === 'critical' ? 'critical' : p.severity === 'warning' ? 'high' : 'normal',
      actionUrl: '/profile',
      templateName: 'auth/security-alert',
      emailPayload: {
        name: p.name,
        title: p.title,
        message: p.message,
        actionUrl: `${frontendUrl}/profile`,
      },
      forceEmail: true,
      correlationId: p.userId,
    });
  };

  const handleOrderPlaced = async (event: IEvent<OrderPlacedPayload>) => {
    const { orderId } = event.payload;
    const order = await dataResolver.getOrderContext(orderId);
    if (!order) {
      logger.warn('Order context not found for order.placed notification', { orderId });
      return;
    }

    const allItems = order.sellerOrders.flatMap((so) =>
      so.items.map((it) => ({
        productName: it.productName,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
      })),
    );
    const formattedTotal = formatCurrency(order.grandTotal, order.currency);

    // 1. Customer Order Placed
    if (documentHooks?.onOrderPlaced) {
      await documentHooks.onOrderPlaced(order.orderId).catch(() => {});
    }
    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.ORDER_PLACED,
      title: `Order Placed #${order.orderNumber}`,
      message: `Your order #${order.orderNumber} for ${formattedTotal} has been placed successfully.`,
      priority: 'normal',
      actionUrl: `/orders/${order.orderId}`,
      entityType: 'order',
      entityId: order.orderId,
      metadata: {
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal,
        currency: order.currency,
        paymentMethod: order.paymentMethod || 'cod',
      },
      templateName: 'orders/order-confirmation',
      emailPayload: {
        customerName: order.customerName,
        orderNumber: order.orderNumber,
        orderId: order.orderId,
        paymentMethod: order.paymentMethod || 'cod',
        paymentStatus: order.paymentStatus,
        grandTotal: order.grandTotal,
        currency: order.currency,
        shippingAddressText: order.shippingAddressText,
        items: allItems,
        orderUrl: `${baseUrl}/orders/${order.orderId}`,
      },
      idempotencyKey: `order-confirmation:${order.orderId}`,
      correlationId: order.orderId,
    });

    // 2. Shopkeeper New Order Received (per shop sub-order)
    for (const so of order.sellerOrders) {
      const sellerTotal = formatCurrency(so.totalAmount, so.currency);
      await dispatchMultiChannel({
        userId: so.sellerId,
        recipientEmail: so.sellerEmail,
        recipientRole: 'shopkeeper',
        category: 'orders',
        eventName: NOTIFICATION_EVENTS.ORDER_PLACED,
        title: `New Order Received #${so.sellerOrderNumber}`,
        message: `${order.customerName} placed order #${so.sellerOrderNumber} (${sellerTotal}) at ${so.shopName}.`,
        priority: 'high',
        actionUrl: '/shopkeeper/orders',
        entityType: 'seller_order',
        entityId: so.sellerOrderId,
        metadata: {
          orderId: order.orderId,
          sellerOrderNumber: so.sellerOrderNumber,
          shopId: so.shopId,
          shopName: so.shopName,
          totalAmount: so.totalAmount,
          currency: so.currency,
        },
        templateName: 'shops/new-order',
        emailPayload: {
          sellerName: so.sellerName,
          shopName: so.shopName,
          sellerOrderNumber: so.sellerOrderNumber,
          parentOrderNumber: order.orderNumber,
          customerName: order.customerName,
          paymentMethod: order.paymentMethod || 'cod',
          paymentStatus: order.paymentStatus,
          totalAmount: so.totalAmount,
          currency: so.currency,
          items: so.items.map((it) => ({
            productName: it.productName,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            lineTotal: it.lineTotal,
          })),
          sellerDashboardUrl: `${baseUrl}/shopkeeper/orders`,
        },
        idempotencyKey: `shop-new-order:${so.sellerOrderId}`,
        correlationId: so.sellerOrderId,
      });
    }

    // 3. Post-Order Low Stock Check
    const productIds = order.sellerOrders
      .flatMap((so) => so.items.map((it) => it.productId))
      .filter((id): id is string => Boolean(id));
    if (productIds.length > 0) {
      const lowStockProducts = await dataResolver.getLowStockProductsByIds(
        productIds,
        lowStockThreshold,
      );
      for (const product of lowStockProducts) {
        await notifyLowStockProduct(product);
      }
    }
  };

  const handleSellerStatusUpdated = async (
    event: IEvent<SellerOrderStatusUpdatedPayload>,
  ) => {
    const { sellerOrderId, newStatus, reason } = event.payload;
    const statusTemplateMap: Record<string, string> = {
      accepted: 'orders/order-accepted',
      rejected: 'orders/order-rejected',
      shipped: 'orders/order-shipped',
      out_for_delivery: 'orders/out-for-delivery',
      delivered: 'orders/order-delivered',
    };

    const ctx = await dataResolver.getSellerOrderContext(sellerOrderId);
    if (!ctx) return;

    const { order, sellerOrder } = ctx;
    const copy = SELLER_STATUS_COPY[newStatus] || {
      title: `Order Update (${newStatus.replace(/_/g, ' ')})`,
      message: (orderNum: string, shopName: string) =>
        `Order #${orderNum} from ${shopName} is now ${newStatus.replace(/_/g, ' ')}.`,
      priority: 'normal' as NotificationPriority,
    };

    const reasonText = reason || sellerOrder.rejectionReason;
    const baseMessage = copy.message(sellerOrder.sellerOrderNumber, sellerOrder.shopName);
    const fullMessage = reasonText ? `${baseMessage} Note: ${reasonText}` : baseMessage;

    if (newStatus === 'cancelled') {
      await dispatchMultiChannel({
        userId: order.customerId,
        recipientEmail: order.customerEmail,
        recipientRole: 'customer',
        category: 'orders',
        eventName: NOTIFICATION_EVENTS.SELLER_STATUS_UPDATED,
        title: copy.title,
        message: fullMessage,
        priority: copy.priority,
        actionUrl: `/orders/${order.orderId}`,
        entityType: 'seller_order',
        entityId: sellerOrder.sellerOrderId,
        metadata: {
          orderId: order.orderId,
          orderNumber: order.orderNumber,
          sellerOrderNumber: sellerOrder.sellerOrderNumber,
          status: newStatus,
        },
        templateName: 'orders/order-cancelled',
        emailPayload: {
          customerName: order.customerName,
          orderNumber: sellerOrder.sellerOrderNumber,
          grandTotal: sellerOrder.totalAmount,
          currency: sellerOrder.currency,
          reason: reasonText || 'Cancelled by seller.',
          orderUrl: `${baseUrl}/orders/${order.orderId}`,
          isPaidOnline: order.paymentStatus === 'paid',
        },
        idempotencyKey: `seller-cancelled-customer:${sellerOrder.sellerOrderId}`,
        correlationId: sellerOrder.sellerOrderId,
      });
      return;
    }

    const templateName = statusTemplateMap[newStatus];
    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: newStatus === 'returned' ? 'returns' : 'orders',
      eventName: NOTIFICATION_EVENTS.SELLER_STATUS_UPDATED,
      title: copy.title,
      message: fullMessage,
      priority: copy.priority,
      actionUrl: `/orders/${order.orderId}`,
      entityType: 'seller_order',
      entityId: sellerOrder.sellerOrderId,
      metadata: {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        sellerOrderNumber: sellerOrder.sellerOrderNumber,
        shopName: sellerOrder.shopName,
        status: newStatus,
      },
      templateName,
      emailPayload: templateName
        ? {
            customerName: order.customerName,
            orderNumber: order.orderNumber,
            sellerOrderNumber: sellerOrder.sellerOrderNumber,
            shopName: sellerOrder.shopName,
            currency: sellerOrder.currency,
            items: sellerOrder.items.map((it) => ({
              productName: it.productName,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              lineTotal: it.lineTotal,
            })),
            orderUrl: `${baseUrl}/orders/${order.orderId}`,
            reason: reasonText,
          }
        : undefined,
      idempotencyKey: `seller-status:${sellerOrder.sellerOrderId}:${newStatus}`,
      correlationId: sellerOrder.sellerOrderId,
    });

    if (documentHooks?.onSellerStatusUpdated) {
      await documentHooks
        .onSellerStatusUpdated({
          orderId: order.orderId,
          sellerOrderId: sellerOrder.sellerOrderId,
          newStatus,
        })
        .catch(() => {});
    }

    if (newStatus === 'delivered') {
      await dispatchSellerOrderReviewReminder(order, sellerOrder);
    }
  };

  const handleOrderCancelled = async (event: IEvent<OrderCancelledPayload>) => {
    const { orderId, reason } = event.payload;
    const order = await dataResolver.getOrderContext(orderId);
    if (!order) return;

    const reasonSuffix = reason ? ` Reason: ${reason}` : '';

    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.ORDER_CANCELLED,
      title: `Order Cancelled #${order.orderNumber}`,
      message: `Your order #${order.orderNumber} has been cancelled.${reasonSuffix}`,
      priority: 'high',
      actionUrl: `/orders/${order.orderId}`,
      entityType: 'order',
      entityId: order.orderId,
      metadata: { orderNumber: order.orderNumber, reason: reason || null },
      templateName: 'orders/order-cancelled',
      emailPayload: {
        customerName: order.customerName,
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal,
        currency: order.currency,
        reason: reason || 'Cancelled upon request.',
        orderUrl: `${baseUrl}/orders/${order.orderId}`,
        isPaidOnline: order.paymentStatus === 'paid',
      },
      idempotencyKey: `order-cancelled-customer:${order.orderId}`,
      correlationId: order.orderId,
    });

    for (const so of order.sellerOrders) {
      await dispatchMultiChannel({
        userId: so.sellerId,
        recipientEmail: so.sellerEmail,
        recipientRole: 'shopkeeper',
        category: 'orders',
        eventName: NOTIFICATION_EVENTS.ORDER_CANCELLED,
        title: `Order Cancelled #${so.sellerOrderNumber}`,
        message: `Order #${so.sellerOrderNumber} at ${so.shopName} was cancelled.${reasonSuffix}`,
        priority: 'high',
        actionUrl: '/shopkeeper/orders',
        entityType: 'seller_order',
        entityId: so.sellerOrderId,
        metadata: {
          orderId: order.orderId,
          sellerOrderNumber: so.sellerOrderNumber,
          shopName: so.shopName,
          reason: reason || null,
        },
        templateName: 'shops/order-cancelled',
        emailPayload: {
          sellerName: so.sellerName,
          shopName: so.shopName,
          sellerOrderNumber: so.sellerOrderNumber,
          parentOrderNumber: order.orderNumber,
          totalAmount: so.totalAmount,
          currency: so.currency,
          reason: reason || 'Order cancelled.',
          sellerDashboardUrl: `${baseUrl}/shopkeeper/orders`,
        },
        idempotencyKey: `order-cancelled-seller:${so.sellerOrderId}`,
        correlationId: so.sellerOrderId,
      });
    }
  };

  const handlePaymentSucceeded = async (event: IEvent<PaymentSucceededPayload>) => {
    const p = event.payload;
    const order = await dataResolver.getOrderContext(p.orderId);
    if (!order) return;

    const formattedAmount = formatCurrency(p.amount, p.currency);

    if (documentHooks?.onPaymentSucceeded) {
      await documentHooks
        .onPaymentSucceeded({
          orderId: p.orderId,
          paymentId: p.paymentId,
          gatewayPaymentId: p.gatewayPaymentId,
          amount: p.amount,
          paymentMethod: p.paymentMethod,
          paidAt: p.paidAt,
        })
        .catch(() => {});
    }

    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: 'payments',
      eventName: NOTIFICATION_EVENTS.PAYMENT_SUCCEEDED,
      title: `Payment Confirmed for #${order.orderNumber}`,
      message: `Your payment of ${formattedAmount} (${(p.paymentMethod || order.paymentMethod || 'Online').toUpperCase()}) was confirmed.`,
      priority: 'normal',
      actionUrl: `/orders/${order.orderId}`,
      entityType: 'payment',
      entityId: p.paymentId,
      metadata: {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        amount: p.amount,
        currency: p.currency,
        gatewayPaymentId: p.gatewayPaymentId,
      },
      templateName: 'payments/payment-success',
      emailPayload: {
        customerName: order.customerName,
        orderNumber: order.orderNumber,
        gatewayPaymentId: p.gatewayPaymentId,
        amount: p.amount,
        currency: p.currency,
        paymentMethod: p.paymentMethod || order.paymentMethod,
        paidAt: p.paidAt || new Date().toISOString(),
        orderUrl: `${baseUrl}/orders/${order.orderId}`,
      },
      idempotencyKey: `payment-success:${p.paymentId}:${p.gatewayPaymentId}`,
      correlationId: p.orderId,
    });
  };

  const handlePaymentFailed = async (event: IEvent<PaymentFailedPayload>) => {
    const p = event.payload;
    const order = await dataResolver.getOrderContext(p.orderId);
    if (!order) return;

    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: 'payments',
      eventName: NOTIFICATION_EVENTS.PAYMENT_FAILED,
      title: `Payment Failed for #${order.orderNumber}`,
      message: `Payment for order #${order.orderNumber} did not complete: ${p.reason}`,
      priority: 'high',
      actionUrl: `/payment/failure?orderId=${order.orderId}`,
      entityType: 'payment',
      entityId: p.paymentId || order.orderId,
      metadata: {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        failureCode: p.failureCode || 'failed',
      },
      templateName: 'payments/payment-failed',
      emailPayload: {
        customerName: order.customerName,
        orderNumber: order.orderNumber,
        amount: order.grandTotal,
        currency: order.currency,
        reason: p.reason,
        checkoutUrl: `${baseUrl}/payment/failure?orderId=${order.orderId}`,
      },
      idempotencyKey: `payment-failed:${order.orderId}:${p.failureCode || 'failed'}`,
      correlationId: order.orderId,
    });
  };

  const handleRefundEvent = async (
    event: IEvent<RefundEventPayload>,
    templateName: 'payments/refund-initiated' | 'payments/refund-confirmation',
  ) => {
    const p = event.payload;
    const order = await dataResolver.getOrderContext(p.orderId);
    if (!order) return;

    const isCompleted = templateName === 'payments/refund-confirmation';
    if (isCompleted && documentHooks?.onRefundCompleted) {
      await documentHooks
        .onRefundCompleted({
          orderId: p.orderId,
          refundRecordId: p.refundRecordId,
        })
        .catch(() => {});
    }
    const suffix = p.refundId || p.refundStatus || 'auto';
    const formattedAmount = formatCurrency(p.amount, p.currency);

    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: 'refunds',
      eventName: event.eventName,
      title: isCompleted
        ? `Refund Completed for #${order.orderNumber}`
        : `Refund Initiated for #${order.orderNumber}`,
      message: `${isCompleted ? 'Refund of' : 'A refund of'} ${formattedAmount} for order #${order.orderNumber} (${p.reason}).`,
      priority: isCompleted ? 'normal' : 'high',
      actionUrl: `/orders/${order.orderId}`,
      entityType: 'refund',
      entityId: p.refundId || order.orderId,
      metadata: {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        amount: p.amount,
        currency: p.currency,
        refundId: p.refundId ?? null,
      },
      templateName,
      emailPayload: {
        recipientName: order.customerName,
        orderNumber: order.orderNumber,
        amount: p.amount,
        currency: p.currency,
        refundId: p.refundId ?? null,
        reason: p.reason,
        orderUrl: `${baseUrl}/orders/${order.orderId}`,
        isShopkeeper: false,
      },
      idempotencyKey: `${templateName}:customer:${order.orderId}:${suffix}`,
      correlationId: order.orderId,
    });

    for (const so of order.sellerOrders) {
      const sellerAmt = formatCurrency(so.totalAmount, so.currency);
      await dispatchMultiChannel({
        userId: so.sellerId,
        recipientEmail: so.sellerEmail,
        recipientRole: 'shopkeeper',
        category: 'refunds',
        eventName: event.eventName,
        title: isCompleted
          ? `Refund Completed #${so.sellerOrderNumber}`
          : `Refund Initiated #${so.sellerOrderNumber}`,
        message: `Refund (${sellerAmt}) on sub-order #${so.sellerOrderNumber}: ${p.reason}`,
        priority: 'normal',
        actionUrl: '/shopkeeper/orders',
        entityType: 'refund',
        entityId: p.refundId || so.sellerOrderId,
        templateName,
        emailPayload: {
          recipientName: so.sellerName,
          orderNumber: so.sellerOrderNumber,
          amount: so.totalAmount,
          currency: so.currency,
          refundId: p.refundId ?? null,
          reason: p.reason,
          orderUrl: `${baseUrl}/shopkeeper/orders`,
          isShopkeeper: true,
        },
        idempotencyKey: `${templateName}:seller:${so.sellerOrderId}:${suffix}`,
        correlationId: so.sellerOrderId,
      });
    }

    // Notify Admins for Return & Refund Requests visibility
    const admins = await resolveAdminRecipients();
    for (const admin of admins) {
      if (!admin.userId) continue;
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientRole: 'admin',
        category: 'refunds',
        eventName: event.eventName,
        title: isCompleted
          ? `Refund Completed: #${order.orderNumber}`
          : `Refund Request: #${order.orderNumber}`,
        message: `Order #${order.orderNumber} (${formattedAmount}): ${p.reason}`,
        priority: 'normal',
        actionUrl: '/admin/notifications',
        entityType: 'refund',
        entityId: p.refundId || order.orderId,
        idempotencyKey: `${templateName}:admin:${order.orderId}:${suffix}:${admin.userId}`,
        correlationId: order.orderId,
      });
    }
  };

  const handleLowStock = async (event: IEvent<LowStockPayload>) => {
    await notifyLowStockProduct(event.payload);
  };

  const handleShopCreated = async (event: IEvent<ShopCreatedPayload>) => {
    const p = event.payload;
    const [admins, owner] = await Promise.all([
      resolveAdminRecipients(),
      dataResolver.getUserContactById(p.ownerId),
    ]);

    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'shops',
        eventName: NOTIFICATION_EVENTS.SHOP_CREATED,
        title: `New Shop Registration: ${p.shopName}`,
        message: `${owner?.name || 'A shopkeeper'} registered "${p.shopName}"${p.category ? ` in ${p.category}` : ''}.`,
        priority: 'normal',
        actionUrl: '/admin/shops',
        entityType: 'shop',
        entityId: p.shopId,
        metadata: {
          shopId: p.shopId,
          shopName: p.shopName,
          ownerId: p.ownerId,
          category: p.category,
          location: p.location,
        },
        templateName: 'admin/shop-registration',
        emailPayload: {
          shopId: p.shopId,
          shopName: p.shopName,
          ownerName: owner?.name || 'Shop Owner',
          ownerEmail: owner?.email || 'N/A',
          category: p.category,
          location: p.location,
          adminUrl: `${baseUrl}/admin/shops`,
        },
        idempotencyKey: `admin-shop-created:${p.shopId}:${dedupeKey}`,
        correlationId: p.shopId,
      });
    }
  };

  const handleWebhookFailed = async (event: IEvent<WebhookFailedPayload>) => {
    const p = event.payload;
    const admins = await resolveAdminRecipients();

    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'payments',
        eventName: NOTIFICATION_EVENTS.WEBHOOK_FAILED,
        title: 'Payment Exception: Webhook Failure',
        message: `Gateway webhook${p.eventType ? ` (${p.eventType})` : ''} failed: ${p.errorMessage}`,
        priority: 'critical',
        actionUrl: '/admin/notifications',
        entityType: 'payment_webhook',
        entityId: p.eventId || p.gatewayOrderId || p.orderId || null,
        metadata: {
          eventId: p.eventId,
          eventType: p.eventType,
          gatewayOrderId: p.gatewayOrderId,
          orderId: p.orderId,
        },
        templateName: 'admin/webhook-failure',
        emailPayload: {
          eventId: p.eventId,
          eventType: p.eventType,
          gatewayOrderId: p.gatewayOrderId,
          orderId: p.orderId,
          errorMessage: p.errorMessage,
          adminUrl: `${baseUrl}/admin`,
        },
        idempotencyKey: p.eventId
          ? `admin-webhook-fail:${p.eventId}:${dedupeKey}`
          : undefined,
        correlationId: p.orderId || p.eventId,
      });
    }
  };

  const handleRefundException = async (event: IEvent<RefundExceptionPayload>) => {
    const p = event.payload;
    const [admins, order] = await Promise.all([
      resolveAdminRecipients(),
      dataResolver.getOrderContext(p.orderId),
    ]);

    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'payments',
        eventName: NOTIFICATION_EVENTS.REFUND_EXCEPTION,
        title: `Payment Exception: Refund Reconciliation`,
        message: `Order #${order?.orderNumber || p.orderId}: ${p.reason}`,
        priority: 'critical',
        actionUrl: '/admin/notifications',
        entityType: 'payment',
        entityId: p.paymentId || p.orderId,
        metadata: {
          orderId: p.orderId,
          orderNumber: order?.orderNumber,
          paymentId: p.paymentId,
          gatewayPaymentId: p.gatewayPaymentId,
        },
        templateName: 'admin/refund-exception',
        emailPayload: {
          orderId: p.orderId,
          orderNumber: order?.orderNumber,
          paymentId: p.paymentId,
          gatewayPaymentId: p.gatewayPaymentId,
          amount: p.amount ?? order?.grandTotal,
          currency: p.currency ?? order?.currency ?? 'INR',
          reason: p.reason,
          adminUrl: `${baseUrl}/admin`,
        },
        idempotencyKey: `admin-refund-exception:${p.orderId}:${p.gatewayPaymentId || 'none'}:${dedupeKey}`,
        correlationId: p.orderId,
      });
    }
  };

  const handleReturnRequested = async (event: IEvent<ReturnRequestedPayload>) => {
    const p = event.payload;
    const [customer, seller, admins] = await Promise.all([
      dataResolver.getUserContactById(p.customerId),
      dataResolver.getUserContactById(p.sellerId),
      resolveAdminRecipients(),
    ]);

    await dispatchMultiChannel({
      userId: p.customerId,
      recipientEmail: customer?.email,
      recipientRole: 'customer',
      category: 'returns',
      eventName: NOTIFICATION_EVENTS.RETURN_REQUESTED,
      title: `Return Requested for #${p.orderNumber}`,
      message: `Your return request for order #${p.orderNumber} (${p.shopName}) has been submitted.`,
      priority: 'normal',
      actionUrl: `/orders/${p.orderId}`,
      entityType: 'return',
      entityId: p.returnId,
      templateName: 'returns/return-requested',
      emailPayload: {
        recipientName: customer?.name || 'Customer',
        orderNumber: p.orderNumber,
        shopName: p.shopName,
        reason: p.reason,
        items: p.items,
        currency: 'INR',
        actionUrl: `${baseUrl}/orders/${p.orderId}`,
        isShopkeeper: false,
      },
      idempotencyKey: `return-requested:customer:${p.returnId}`,
      correlationId: p.returnId,
    });

    await dispatchMultiChannel({
      userId: p.sellerId,
      recipientEmail: seller?.email,
      recipientRole: 'shopkeeper',
      category: 'returns',
      eventName: NOTIFICATION_EVENTS.RETURN_REQUESTED,
      title: `Return Request: #${p.orderNumber}`,
      message: `A customer requested a return for order #${p.orderNumber} (${p.reason}).`,
      priority: 'high',
      actionUrl: '/shopkeeper/orders',
      entityType: 'return',
      entityId: p.returnId,
      templateName: 'returns/return-requested',
      emailPayload: {
        recipientName: seller?.name || 'Seller',
        orderNumber: p.orderNumber,
        shopName: p.shopName,
        reason: p.reason,
        items: p.items,
        currency: 'INR',
        actionUrl: `${baseUrl}/shopkeeper/orders`,
        isShopkeeper: true,
      },
      idempotencyKey: `return-requested:seller:${p.returnId}`,
      correlationId: p.returnId,
    });

    for (const admin of admins) {
      if (!admin.userId) continue;
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientRole: 'admin',
        category: 'returns',
        eventName: NOTIFICATION_EVENTS.RETURN_REQUESTED,
        title: `Return Request Submitted: #${p.orderNumber}`,
        message: `Return request raised for ${p.shopName} on order #${p.orderNumber}: ${p.reason}`,
        priority: 'normal',
        actionUrl: '/admin/notifications',
        entityType: 'return',
        entityId: p.returnId,
        idempotencyKey: `return-requested:admin:${p.returnId}:${admin.userId}`,
        correlationId: p.returnId,
      });
    }
  };

  const handleReturnDecision = async (event: IEvent<ReturnDecisionPayload>) => {
    const p = event.payload;
    const customer = await dataResolver.getUserContactById(p.customerId);
    const isApproved = p.decision === 'approved';
    await dispatchMultiChannel({
      userId: p.customerId,
      recipientEmail: customer?.email,
      recipientRole: 'customer',
      category: 'returns',
      eventName: NOTIFICATION_EVENTS.RETURN_DECISION,
      title: `Return ${isApproved ? 'Approved' : 'Rejected'} for #${p.orderNumber}`,
      message: isApproved
        ? `Your return for order #${p.orderNumber} was approved${p.refundAmount ? ` (${formatCurrency(p.refundAmount, p.currency || 'INR')})` : ''}.`
        : `Your return for order #${p.orderNumber} was rejected${p.reason ? `: ${p.reason}` : '.'}`,
      priority: 'high',
      actionUrl: `/orders/${p.orderId}`,
      entityType: 'return',
      entityId: p.returnId,
      templateName: 'returns/return-status',
      emailPayload: {
        customerName: customer?.name || 'Customer',
        orderNumber: p.orderNumber,
        decision: p.decision,
        reason: p.reason,
        refundAmount: p.refundAmount,
        currency: p.currency || 'INR',
        orderUrl: `${baseUrl}/orders/${p.orderId}`,
      },
      idempotencyKey: `return-decision:${p.returnId}:${p.decision}`,
      correlationId: p.returnId,
    });
  };

  const handleSettlementCompleted = async (
    event: IEvent<SettlementCompletedPayload>,
  ) => {
    const p = event.payload;
    const seller = await dataResolver.getUserContactById(p.sellerId);
    const formattedAmount = formatCurrency(p.amount, p.currency);

    await dispatchMultiChannel({
      userId: p.sellerId,
      recipientEmail: seller?.email,
      recipientRole: 'shopkeeper',
      category: 'payments',
      eventName: NOTIFICATION_EVENTS.SETTLEMENT_COMPLETED,
      title: `Settlement Completed (${formattedAmount})`,
      message: `Payout of ${formattedAmount} for ${p.shopName} has been settled${p.referenceNumber ? ` (Ref: ${p.referenceNumber})` : ''}.`,
      priority: 'normal',
      actionUrl: '/shopkeeper/earnings',
      entityType: 'settlement',
      entityId: p.settlementId,
      templateName: 'shops/settlement-completed',
      emailPayload: {
        sellerName: seller?.name || 'Seller',
        shopName: p.shopName,
        amount: p.amount,
        currency: p.currency,
        referenceNumber: p.referenceNumber,
        settledAt: p.settledAt,
        dashboardUrl: `${baseUrl}/shopkeeper/earnings`,
      },
      idempotencyKey: `settlement-completed:${p.settlementId}`,
      correlationId: p.settlementId,
    });
  };

  const handleSettlementRequested = async (
    event: IEvent<SettlementRequestedPayload>,
  ) => {
    const p = event.payload;
    const [admins, seller] = await Promise.all([
      resolveAdminRecipients(),
      dataResolver.getUserContactById(p.sellerId),
    ]);
    const formattedAmount = formatCurrency(p.amount, p.currency);
    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'payments',
        eventName: NOTIFICATION_EVENTS.SETTLEMENT_REQUESTED,
        title: `Settlement Requested (${formattedAmount})`,
        message: `${seller?.name || p.shopName} requested a payout of ${formattedAmount} (${p.settlementNumber}).`,
        priority: 'normal',
        actionUrl: '/admin/finance',
        entityType: 'settlement',
        entityId: p.settlementId,
        templateName: 'admin/platform-alert',
        emailPayload: {
          title: `New Settlement Request ${p.settlementNumber}`,
          message: `${p.shopName} (${seller?.name || 'Seller'}) requested a settlement of ${formattedAmount}.`,
          severity: 'info',
          adminUrl: `${baseUrl}/admin/finance`,
        },
        idempotencyKey: `settlement-requested:${p.settlementId}:${dedupeKey}`,
        correlationId: p.settlementId,
      });
    }
  };

  const handleSettlementStatusUpdated = async (
    event: IEvent<SettlementStatusUpdatedPayload>,
  ) => {
    const p = event.payload;
    const seller = await dataResolver.getUserContactById(p.sellerId);
    const formattedAmount = formatCurrency(p.amount, p.currency);
    const title =
      p.status === 'approved'
        ? `Settlement Approved (${formattedAmount})`
        : p.status === 'rejected'
          ? `Settlement Rejected (${p.settlementNumber})`
          : `Settlement Payout Failed (${p.settlementNumber})`;
    const message =
      p.status === 'approved'
        ? `Your settlement ${p.settlementNumber} for ${p.shopName} (${formattedAmount}) has been approved and queued for payout.`
        : `Settlement ${p.settlementNumber} for ${p.shopName} was marked ${p.status}.${p.reason ? ` Reason: ${p.reason}` : ''}`;

    await dispatchMultiChannel({
      userId: p.sellerId,
      recipientEmail: seller?.email,
      recipientRole: 'shopkeeper',
      category: 'payments',
      eventName: NOTIFICATION_EVENTS.SETTLEMENT_STATUS_UPDATED,
      title,
      message,
      priority: p.status === 'approved' ? 'normal' : 'high',
      actionUrl: '/shopkeeper/earnings',
      entityType: 'settlement',
      entityId: p.settlementId,
      templateName: 'admin/platform-alert',
      emailPayload: {
        title,
        message,
        severity: p.status === 'approved' ? 'info' : 'warning',
        adminUrl: `${baseUrl}/shopkeeper/earnings`,
      },
      idempotencyKey: `settlement-status:${p.settlementId}:${p.status}`,
      correlationId: p.settlementId,
    });
  };

  const handleShopVerificationUpdated = async (
    event: IEvent<ShopVerificationUpdatedPayload>,
  ) => {
    const p = event.payload;
    const seller = await dataResolver.getUserContactById(p.ownerId);
    await dispatchMultiChannel({
      userId: p.ownerId,
      recipientEmail: seller?.email,
      recipientRole: 'shopkeeper',
      category: 'shops',
      eventName: NOTIFICATION_EVENTS.SHOP_VERIFICATION_UPDATED,
      title: `Shop Verification: ${p.status.replace(/_/g, ' ')}`,
      message: `Verification status for "${p.shopName}" is now ${p.status.replace(/_/g, ' ')}.${p.notes ? ` ${p.notes}` : ''}`,
      priority: p.status === 'rejected' ? 'high' : 'normal',
      actionUrl: '/shopkeeper/shops',
      entityType: 'shop',
      entityId: p.shopId,
      templateName: 'shops/account-verification',
      emailPayload: {
        sellerName: seller?.name || 'Seller',
        shopName: p.shopName,
        status: p.status,
        notes: p.notes,
        dashboardUrl: `${baseUrl}/shopkeeper/shops`,
      },
      idempotencyKey: `shop-verification-updated:${p.shopId}:${p.status}`,
      correlationId: p.shopId,
    });
  };

  const handleShopVerificationRequested = async (
    event: IEvent<ShopVerificationRequestedPayload>,
  ) => {
    const p = event.payload;
    const [admins, owner] = await Promise.all([
      resolveAdminRecipients(),
      dataResolver.getUserContactById(p.ownerId),
    ]);
    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'shops',
        eventName: NOTIFICATION_EVENTS.SHOP_VERIFICATION_REQUESTED,
        title: `Shop Verification Requested: ${p.shopName}`,
        message: `${owner?.name || 'Shop Owner'} submitted "${p.shopName}" for verification.`,
        priority: 'normal',
        actionUrl: '/admin/shops',
        entityType: 'shop',
        entityId: p.shopId,
        templateName: 'admin/shop-verification',
        emailPayload: {
          shopId: p.shopId,
          shopName: p.shopName,
          ownerName: owner?.name || 'Shop Owner',
          ownerEmail: owner?.email || 'N/A',
          adminUrl: `${baseUrl}/admin/shops`,
        },
        idempotencyKey: `admin-shop-verification:${p.shopId}:${dedupeKey}`,
        correlationId: p.shopId,
      });
    }
  };

  const handleOrderDisputed = async (event: IEvent<OrderDisputedPayload>) => {
    const p = event.payload;
    const admins = await resolveAdminRecipients();
    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'disputes',
        eventName: NOTIFICATION_EVENTS.ORDER_DISPUTED,
        title: `Order Dispute Raised: #${p.orderNumber}`,
        message: `Dispute opened for order #${p.orderNumber}: ${p.reason}`,
        priority: 'high',
        actionUrl: '/admin/orders',
        entityType: 'dispute',
        entityId: p.disputeId,
        templateName: 'admin/disputed-order',
        emailPayload: {
          disputeId: p.disputeId,
          orderNumber: p.orderNumber,
          orderId: p.orderId,
          reason: p.reason,
          amount: p.amount,
          currency: p.currency || 'INR',
          adminUrl: `${baseUrl}/admin`,
        },
        idempotencyKey: `admin-dispute:${p.disputeId}:${dedupeKey}`,
        correlationId: p.disputeId,
      });
    }
  };

  const handleDisputeResolved = async (event: IEvent<DisputeResolvedPayload>) => {
    const p = event.payload;
    const customer = await dataResolver.getUserContactById(p.customerId);
    await dispatchMultiChannel({
      userId: p.customerId,
      recipientEmail: customer?.email,
      recipientRole: 'customer',
      category: 'disputes',
      eventName: NOTIFICATION_EVENTS.DISPUTE_RESOLVED,
      title: `Dispute Resolved: ${p.disputeNumber}`,
      message: `Dispute ${p.disputeNumber} for order #${p.orderNumber} was resolved (${p.outcome.replace(/_/g, ' ')}): ${p.resolutionNotes}`,
      priority: 'high',
      actionUrl: '/disputes',
      entityType: 'dispute',
      entityId: p.disputeId,
      idempotencyKey: `dispute-resolved:customer:${p.disputeId}`,
      correlationId: p.disputeId,
    });

    if (p.sellerId) {
      await dispatchMultiChannel({
        userId: p.sellerId,
        recipientRole: 'shopkeeper',
        category: 'disputes',
        eventName: NOTIFICATION_EVENTS.DISPUTE_RESOLVED,
        title: `Dispute Closed: ${p.disputeNumber}`,
        message: `Admin resolved dispute ${p.disputeNumber} (${p.outcome.replace(/_/g, ' ')}).`,
        priority: 'normal',
        actionUrl: '/shopkeeper/returns',
        entityType: 'dispute',
        entityId: p.disputeId,
        idempotencyKey: `dispute-resolved:seller:${p.disputeId}`,
        correlationId: p.disputeId,
      });
    }
  };

  const handleReplacementDispatched = async (event: IEvent<ReplacementDispatchedPayload>) => {
    const p = event.payload;
    const customer = await dataResolver.getUserContactById(p.customerId);
    await dispatchMultiChannel({
      userId: p.customerId,
      recipientEmail: customer?.email,
      recipientRole: 'customer',
      category: 'returns',
      eventName: NOTIFICATION_EVENTS.REPLACEMENT_DISPATCHED,
      title: `Replacement Dispatched: ${p.returnNumber}`,
      message: `Your replacement for order #${p.orderNumber} (${p.returnNumber}) has been dispatched.${p.replacementNotes ? ` ${p.replacementNotes}` : ''}`,
      priority: 'high',
      actionUrl: `/returns`,
      entityType: 'return',
      entityId: p.returnId,
      idempotencyKey: `replacement-dispatched:${p.returnId}`,
      correlationId: p.returnId,
    });
  };

  const dispatchSellerOrderReviewReminder = async (
    order: Awaited<ReturnType<NotificationDataResolverPort['getOrderContext']>>,
    sellerOrder: NonNullable<Awaited<ReturnType<NotificationDataResolverPort['getSellerOrderContext']>>>['sellerOrder'],
  ) => {
    if (!order) return;
    const reviewItems = sellerOrder.items
      .filter((it) => Boolean(it.productId))
      .map((it) => ({
        productName: it.productName,
        reviewUrl: `${baseUrl}/products/${it.productId}`,
      }));

    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.REVIEW_REMINDER,
      title: `Share Your Review for Order #${order.orderNumber}`,
      message: `Your package #${sellerOrder.sellerOrderNumber} from ${sellerOrder.shopName} was delivered! Rate your items and shop experience.`,
      priority: 'low',
      actionUrl: `/orders/${order.orderId}`,
      entityType: 'order',
      entityId: order.orderId,
      metadata: {
        orderId: order.orderId,
        sellerOrderId: sellerOrder.sellerOrderId,
        shopId: sellerOrder.shopId,
      },
      templateName: 'orders/review-reminder',
      emailPayload: {
        customerName: order.customerName,
        orderNumber: order.orderNumber,
        items: reviewItems,
        orderUrl: `${baseUrl}/orders/${order.orderId}`,
      },
      idempotencyKey: `review-reminder:${order.orderId}:${sellerOrder.sellerOrderId}`,
      correlationId: sellerOrder.sellerOrderId,
    });
  };

  const handleReviewReminder = async (event: IEvent<ReviewReminderPayload>) => {
    const p = event.payload;
    const customer = await dataResolver.getUserContactById(p.customerId);
    await dispatchMultiChannel({
      userId: p.customerId,
      recipientEmail: customer?.email,
      recipientRole: 'customer',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.REVIEW_REMINDER,
      title: `Review Your Order #${p.orderNumber}`,
      message: `How were the items in order #${p.orderNumber}? Share a quick review.`,
      priority: 'low',
      actionUrl: `/orders/${p.orderId}`,
      entityType: 'order',
      entityId: p.orderId,
      templateName: 'orders/review-reminder',
      emailPayload: {
        customerName: customer?.name || 'Customer',
        orderNumber: p.orderNumber,
        items: p.items.map((it) => ({
          productName: it.productName,
          reviewUrl: `${baseUrl}/products/${it.productId}`,
        })),
        orderUrl: `${baseUrl}/orders/${p.orderId}`,
      },
      idempotencyKey: `review-reminder:${p.orderId}`,
      correlationId: p.orderId,
    });
  };

  const handleReviewSubmitted = async (event: IEvent<ReviewSubmittedPayload>) => {
    const p = event.payload;
    if (!p.shopId) return;
    const shopOwner = await dataResolver.getShopOwnerContact(p.shopId);
    if (!shopOwner) return;

    const targetLabel =
      p.reviewType === 'product'
        ? p.productName || 'your product'
        : shopOwner.shopName || p.shopName || 'your shop';

    await dispatchMultiChannel({
      userId: shopOwner.ownerId,
      recipientEmail: shopOwner.ownerEmail,
      recipientRole: 'shopkeeper',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.REVIEW_SUBMITTED,
      title: `New ${p.rating}★ ${p.reviewType === 'product' ? 'Product' : 'Shop'} Review`,
      message: `${p.authorName} left a ${p.rating}-star verified review on ${targetLabel}.`,
      priority: 'low',
      actionUrl: '/shopkeeper/reviews',
      entityType: p.reviewType === 'product' ? 'product_review' : 'shop_review',
      entityId: p.reviewId,
      idempotencyKey: `review-submitted:${p.reviewType}:${p.reviewId}`,
      correlationId: p.reviewId,
    });
  };

  const handleReviewReported = async (event: IEvent<ReviewReportedPayload>) => {
    const p = event.payload;
    if (!p.autoFlagged && p.reportCount > 1) return;
    const admins = await dataResolver.getAdminUsers();
    for (const admin of admins) {
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'platform',
        eventName: NOTIFICATION_EVENTS.REVIEW_REPORTED,
        title: p.autoFlagged
          ? `Review Auto-Flagged for Moderation`
          : `New Review Report (${p.reason})`,
        message: `A ${p.reviewType} review (${p.reviewId.slice(0, 8)}) was reported for "${p.reason}" (${p.reportCount} report(s)).`,
        priority: p.autoFlagged ? 'high' : 'normal',
        actionUrl: '/admin/reviews',
        entityType: 'review_report',
        entityId: p.reportId,
        idempotencyKey: `review-reported:${p.reportId}:${admin.userId}`,
        correlationId: p.reportId,
      });
    }
  };

  const handleReviewModerated = async (event: IEvent<ReviewModeratedPayload>) => {
    const p = event.payload;
    const customer = await dataResolver.getUserContactById(p.authorId);
    if (!customer) return;

    await dispatchMultiChannel({
      userId: customer.userId,
      recipientEmail: customer.email,
      recipientRole: 'customer',
      category: 'platform',
      eventName: NOTIFICATION_EVENTS.REVIEW_MODERATED,
      title: `Update on Your ${p.reviewType === 'product' ? 'Product' : 'Shop'} Review`,
      message: `Your review status was updated to "${p.newStatus}" by platform moderation.${p.reason ? ` Reason: ${p.reason}` : ''}`,
      priority: 'normal',
      actionUrl: '/my-reviews',
      entityType: p.reviewType === 'product' ? 'product_review' : 'shop_review',
      entityId: p.reviewId,
      idempotencyKey: `review-moderated:${p.reviewId}:${p.action}:${p.newStatus}`,
      correlationId: p.reviewId,
    });
  };

  const handlePlatformAlert = async (event: IEvent<PlatformAlertPayload>) => {
    const p = event.payload;
    const targetRoles: RecipientRole[] =
      Array.isArray(p.targetRoles) && p.targetRoles.length > 0
        ? p.targetRoles
        : ['admin'];
    const sendInApp = p.sendInApp !== false;
    const sendEmail = p.sendEmail !== false;

    const priority: NotificationPriority =
      p.severity === 'critical' ? 'critical' : p.severity === 'warning' ? 'high' : 'normal';

    const nonAdminRoles = targetRoles.filter((role) => role !== 'admin');
    const [admins, otherUsers] = await Promise.all([
      targetRoles.includes('admin') ? resolveAdminRecipients() : Promise.resolve([]),
      nonAdminRoles.length > 0 && typeof dataResolver.getUsersByRecipientRoles === 'function'
        ? dataResolver.getUsersByRecipientRoles(nonAdminRoles)
        : Promise.resolve([]),
    ]);

    const getActionPathForRole = (role: RecipientRole): string => {
      if (role === 'admin') return '/admin/notifications';
      if (role === 'shopkeeper') return '/shopkeeper/notifications';
      return '/notifications';
    };

    const recipients: Array<{
      userId: string | null;
      email: string | null;
      recipientRole: RecipientRole;
    }> = [
      ...admins.map((a) => ({
        userId: a.userId,
        email: a.email,
        recipientRole: 'admin' as RecipientRole,
      })),
      ...otherUsers.map((u) => ({
        userId: u.userId,
        email: u.email,
        recipientRole: toRecipientRole(u.role === 'user' ? 'customer' : u.role),
      })),
    ];

    for (const recipient of recipients) {
      const actionPath = getActionPathForRole(recipient.recipientRole);
      const dedupeKey = recipient.userId || recipient.email || recipient.recipientRole;
      await dispatchMultiChannel({
        userId: recipient.userId,
        recipientEmail: recipient.email,
        recipientRole: recipient.recipientRole,
        category: 'platform',
        eventName: NOTIFICATION_EVENTS.PLATFORM_ALERT,
        title: p.title,
        message: p.message,
        priority,
        actionUrl: actionPath,
        entityType: 'alert',
        entityId: p.alertId,
        metadata: {
          severity: p.severity,
          targetRoles,
          ...(p.metadata || {}),
        },
        skipInApp: !sendInApp,
        templateName: sendEmail ? 'admin/platform-alert' : undefined,
        emailPayload: sendEmail
          ? {
              alertId: p.alertId,
              severity: p.severity,
              title: p.title,
              message: p.message,
              adminUrl: `${baseUrl}${actionPath}`,
              isNonAdmin: recipient.recipientRole !== 'admin',
            }
          : undefined,
        idempotencyKey: `platform-alert:${p.alertId}:${recipient.recipientRole}:${dedupeKey}`,
        correlationId: p.alertId,
      });
    }
  };

  const handleShipmentLifecycle = async (
    event: IEvent<ShipmentNotificationPayload>,
  ) => {
    const p = event.payload;
    const ctx = await dataResolver.getSellerOrderContext(p.sellerOrderId);
    if (!ctx) return;

    const { order, sellerOrder } = ctx;
    const trackPath = `/track/${p.trackingNumber}`;
    const fullTrackUrl = `${baseUrl}${trackPath}`;

    let title = `Shipment Update (#${p.trackingNumber})`;
    let message = `${p.courierName} shipment for package #${sellerOrder.sellerOrderNumber} has an update.`;
    let priority: NotificationPriority = 'normal';
    let templateName: string | undefined;

    switch (event.eventName) {
      case NOTIFICATION_EVENTS.SHIPMENT_CREATED:
        title = `Shipment Created (${p.courierName})`;
        message = `Tracking #${p.trackingNumber} assigned for package #${sellerOrder.sellerOrderNumber}.`;
        break;
      case NOTIFICATION_EVENTS.SHIPMENT_PICKUP_SCHEDULED:
        title = `Courier Pickup Scheduled`;
        message = `${p.courierName} pickup scheduled for package #${sellerOrder.sellerOrderNumber} (${p.pickupSlot || 'Upcoming slot'}). Track: ${p.trackingNumber}`;
        break;
      case NOTIFICATION_EVENTS.SHIPMENT_IN_TRANSIT:
        title = `Package In Transit`;
        message = `Your package #${sellerOrder.sellerOrderNumber} via ${p.courierName} is in transit${p.location ? ` (${p.location})` : ''}. AWB: ${p.trackingNumber}`;
        templateName = 'orders/order-shipped';
        break;
      case NOTIFICATION_EVENTS.SHIPMENT_OUT_FOR_DELIVERY:
        title = `Out for Delivery Today`;
        message = `Your package #${sellerOrder.sellerOrderNumber} (${p.courierName}, AWB ${p.trackingNumber}) is out for delivery!`;
        priority = 'high';
        templateName = 'orders/out-for-delivery';
        break;
      case NOTIFICATION_EVENTS.SHIPMENT_DELIVERED:
        title = `Package Delivered`;
        message = `Package #${sellerOrder.sellerOrderNumber} was delivered to ${p.receiverName || 'recipient'} via ${p.courierName}.`;
        templateName = 'orders/order-delivered';
        break;
      case NOTIFICATION_EVENTS.SHIPMENT_DELIVERY_FAILED:
        title = `Delivery Attempt Failed (${p.attempts || 1}/${p.maxAttempts || 3})`;
        message = `Delivery attempt failed for AWB ${p.trackingNumber}: ${p.reason || 'Recipient unavailable'}.`;
        priority = 'high';
        break;
      case NOTIFICATION_EVENTS.SHIPMENT_RTO_INITIATED:
        title = `Return to Origin (RTO) Initiated`;
        message = `Shipment ${p.trackingNumber} is returning to seller: ${p.reason || 'Max delivery attempts reached'}.`;
        priority = 'high';
        break;
    }

    await dispatchMultiChannel({
      userId: order.customerId,
      recipientEmail: order.customerEmail,
      recipientRole: 'customer',
      category: 'orders',
      eventName: event.eventName,
      title,
      message,
      priority,
      actionUrl: trackPath,
      entityType: 'shipment',
      entityId: p.shipmentId,
      metadata: {
        orderId: order.orderId,
        sellerOrderId: sellerOrder.sellerOrderId,
        trackingNumber: p.trackingNumber,
        trackingUrl: fullTrackUrl,
        courierName: p.courierName,
        podImageUrl: p.podImageUrl || null,
      },
      templateName,
      emailPayload: templateName
        ? {
            customerName: order.customerName,
            orderNumber: order.orderNumber,
            sellerOrderNumber: sellerOrder.sellerOrderNumber,
            shopName: sellerOrder.shopName,
            currency: sellerOrder.currency,
            items: sellerOrder.items.map((it) => ({
              productName: it.productName,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              lineTotal: it.lineTotal,
            })),
            orderUrl: fullTrackUrl,
            reason: p.reason,
          }
        : undefined,
      idempotencyKey: `shipment:${event.eventName}:${p.shipmentId}:${p.attempts || 0}`,
      correlationId: p.shipmentId,
    });

    if (
      event.eventName === NOTIFICATION_EVENTS.SHIPMENT_DELIVERED &&
      documentHooks?.onSellerStatusUpdated
    ) {
      await documentHooks
        .onSellerStatusUpdated({
          orderId: p.orderId,
          sellerOrderId: p.sellerOrderId,
          newStatus: 'delivered',
        })
        .catch(() => {});
    }

    if (event.eventName === NOTIFICATION_EVENTS.SHIPMENT_DELIVERED) {
      await dispatchSellerOrderReviewReminder(order, sellerOrder);
    }

    if (
      event.eventName === NOTIFICATION_EVENTS.SHIPMENT_DELIVERY_FAILED ||
      event.eventName === NOTIFICATION_EVENTS.SHIPMENT_RTO_INITIATED
    ) {
      await dispatchMultiChannel({
        userId: sellerOrder.sellerId,
        recipientEmail: sellerOrder.sellerEmail,
        recipientRole: 'shopkeeper',
        category: 'orders',
        eventName: event.eventName,
        title,
        message,
        priority: 'high',
        actionUrl: '/shopkeeper/shipments',
        entityType: 'shipment',
        entityId: p.shipmentId,
        metadata: {
          orderId: order.orderId,
          sellerOrderId: sellerOrder.sellerOrderId,
          trackingNumber: p.trackingNumber,
        },
        idempotencyKey: `shipment-seller:${event.eventName}:${p.shipmentId}:${p.attempts || 0}`,
        correlationId: p.shipmentId,
      });
    }
  };

  const handleProductBackInStock = async (
    event: IEvent<ProductBackInStockPayload>,
  ) => {
    const p = event.payload;
    if (!p?.productId || typeof dataResolver.getBackInStockRecipients !== 'function') {
      return;
    }

    const recipients = await dataResolver.getBackInStockRecipients(p.productId);
    if (recipients.length === 0) return;

    const productPath = `/products/${p.productId}`;
    const productUrl = `${baseUrl}${productPath}`;
    const formattedPrice = formatCurrency(p.price || 0, 'INR');
    const bucketKey = event.occurredOn
      ? Math.floor(new Date(event.occurredOn).getTime() / 60_000)
      : Math.floor(Date.now() / 60_000);

    const notifiedUserIds: string[] = [];

    for (const recipient of recipients) {
      await dispatchMultiChannel({
        userId: recipient.userId,
        recipientEmail: recipient.email,
        recipientRole: 'customer',
        category: 'alerts',
        eventName: NOTIFICATION_EVENTS.PRODUCT_BACK_IN_STOCK,
        title: `Back in Stock: ${p.productName}`,
        message: `${p.productName} is available again at ${formattedPrice} (${p.availableQuantity} unit(s) in stock).`,
        priority: 'high',
        actionUrl: productPath,
        entityType: 'product',
        entityId: p.productId,
        metadata: {
          productId: p.productId,
          productName: p.productName,
          availableQuantity: p.availableQuantity,
          price: p.price,
          imageUrl: p.imageUrl ?? null,
        },
        templateName: 'engagement/back-in-stock',
        emailPayload: {
          customerName: recipient.name || 'Customer',
          productName: p.productName,
          availableQuantity: p.availableQuantity,
          price: p.price,
          productUrl,
        },
        idempotencyKey: `back-in-stock:${p.productId}:${recipient.userId}:${bucketKey}`,
        correlationId: p.productId,
      });

      if (recipient.userId) {
        notifiedUserIds.push(recipient.userId);
      }
    }

    if (
      notifiedUserIds.length > 0 &&
      typeof dataResolver.markProductAlertsNotified === 'function'
    ) {
      await dataResolver
        .markProductAlertsNotified({
          productId: p.productId,
          alertType: 'back_in_stock',
          userIds: notifiedUserIds,
        })
        .catch((err) => {
          logger.warn('Failed to mark back_in_stock alerts as notified', {
            productId: p.productId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }
  };

  const handleProductPriceDrop = async (
    event: IEvent<ProductPriceDropPayload>,
  ) => {
    const p = event.payload;
    if (!p?.productId || typeof dataResolver.getPriceDropRecipients !== 'function') {
      return;
    }

    const recipients = await dataResolver.getPriceDropRecipients(
      p.productId,
      Number(p.newPrice),
    );
    if (recipients.length === 0) return;

    const productPath = `/products/${p.productId}`;
    const productUrl = `${baseUrl}${productPath}`;
    const formattedOld = formatCurrency(p.oldPrice || 0, 'INR');
    const formattedNew = formatCurrency(p.newPrice || 0, 'INR');
    const dayKey = new Date().toISOString().slice(0, 10);

    const notifiedUserIds: string[] = [];

    for (const recipient of recipients) {
      await dispatchMultiChannel({
        userId: recipient.userId,
        recipientEmail: recipient.email,
        recipientRole: 'customer',
        category: 'alerts',
        eventName: NOTIFICATION_EVENTS.PRODUCT_PRICE_DROP,
        title: `Price Drop (${p.discountPercent}% OFF): ${p.productName}`,
        message: `${p.productName} dropped from ${formattedOld} to ${formattedNew}.`,
        priority: 'normal',
        actionUrl: productPath,
        entityType: 'product',
        entityId: p.productId,
        metadata: {
          productId: p.productId,
          productName: p.productName,
          oldPrice: p.oldPrice,
          newPrice: p.newPrice,
          dropAmount: p.dropAmount,
          discountPercent: p.discountPercent,
          imageUrl: p.imageUrl ?? null,
        },
        templateName: 'engagement/price-drop',
        emailPayload: {
          customerName: recipient.name || 'Customer',
          productName: p.productName,
          oldPrice: p.oldPrice,
          newPrice: p.newPrice,
          discountPercent: p.discountPercent,
          productUrl,
        },
        idempotencyKey: `price-drop:${p.productId}:${p.newPrice}:${recipient.userId}:${dayKey}`,
        correlationId: p.productId,
      });

      if (recipient.userId) {
        notifiedUserIds.push(recipient.userId);
      }
    }

    if (
      notifiedUserIds.length > 0 &&
      typeof dataResolver.markProductAlertsNotified === 'function'
    ) {
      await dataResolver
        .markProductAlertsNotified({
          productId: p.productId,
          alertType: 'price_drop',
          userIds: notifiedUserIds,
          notifiedPrice: p.newPrice,
        })
        .catch((err) => {
          logger.warn('Failed to update price_drop alert last_notified_price', {
            productId: p.productId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }
  };

  const handleSupportTicketCreated = async (event: IEvent<SupportTicketCreatedPayload>) => {
    const p = event.payload;
    const trackingUrl = p.guestRawToken
      ? `${baseUrl}/support/track?ticket=${encodeURIComponent(p.ticketNumber)}&token=${encodeURIComponent(p.guestRawToken)}`
      : `${baseUrl}/support/tickets/${p.ticketId}`;

    const emailPayload = {
      customerName: p.contactName,
      ticketNumber: p.ticketNumber,
      subject: p.subject,
      category: p.category,
      priority: p.priority,
      slaDueAt: p.slaDueAt,
      trackingUrl,
    };

    if (p.userId) {
      await dispatchMultiChannel({
        userId: p.userId,
        recipientEmail: p.contactEmail,
        recipientRole: 'customer',
        category: 'support',
        eventName: SUPPORT_EVENTS.TICKET_CREATED,
        title: `Support Ticket Created (#${p.ticketNumber})`,
        message: `We received your support request "${p.subject}".`,
        priority: p.priority === 'urgent' ? 'high' : 'normal',
        actionUrl: `/support/tickets/${p.ticketId}`,
        entityType: 'support_ticket',
        entityId: p.ticketId,
        templateName: 'support/ticket-created',
        emailPayload,
        idempotencyKey: `support-created:${p.ticketId}`,
        correlationId: p.ticketId,
      });
    } else if (p.contactEmail) {
      const rendered = renderEmailByTemplate('support/ticket-created', emailPayload);
      await sendNotificationEmail({
        eventName: SUPPORT_EVENTS.TICKET_CREATED,
        recipientEmail: p.contactEmail,
        recipientRole: 'customer',
        templateName: 'support/ticket-created',
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        payload: emailPayload,
        idempotencyKey: `support-created-guest:${p.ticketId}`,
        correlationId: p.ticketId,
      });
    }

    const admins = await resolveAdminRecipients();
    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: p.priority === 'urgent' || p.priority === 'high' ? admin.email : null,
        recipientRole: 'admin',
        category: 'support',
        eventName: SUPPORT_EVENTS.TICKET_CREATED,
        title: `New Support Ticket #${p.ticketNumber} (${p.priority.toUpperCase()})`,
        message: `${p.contactName}: ${p.subject}`,
        priority: p.priority === 'urgent' ? 'critical' : p.priority === 'high' ? 'high' : 'normal',
        actionUrl: `/admin/support/${p.ticketId}`,
        entityType: 'support_ticket',
        entityId: p.ticketId,
        templateName:
          p.priority === 'urgent' || p.priority === 'high' ? 'admin/platform-alert' : undefined,
        emailPayload:
          p.priority === 'urgent' || p.priority === 'high'
            ? {
                title: `New ${p.priority.toUpperCase()} Support Ticket #${p.ticketNumber}`,
                message: `${p.contactName} (${p.contactEmail}) opened "${p.subject}" [${p.category}].`,
                severity: p.priority === 'urgent' ? 'critical' : 'warning',
                adminUrl: `${baseUrl}/admin/support/${p.ticketId}`,
              }
            : undefined,
        idempotencyKey: `admin-support-created:${p.ticketId}:${dedupeKey}`,
        correlationId: p.ticketId,
      });
    }
  };

  const handleSupportTicketReplied = async (event: IEvent<SupportTicketRepliedPayload>) => {
    const p = event.payload;
    if (p.isInternal) return;

    if (p.senderRole === 'admin') {
      const ticketUrl = `${baseUrl}/support/tickets/${p.ticketId}`;
      const emailPayload = {
        recipientName: p.recipientName,
        ticketNumber: p.ticketNumber,
        subject: p.subject,
        senderName: p.senderName,
        messagePreview: p.messagePreview,
        ticketUrl,
      };

      if (p.recipientUserId) {
        await dispatchMultiChannel({
          userId: p.recipientUserId,
          recipientEmail: p.recipientEmail,
          recipientRole: 'customer',
          category: 'support',
          eventName: SUPPORT_EVENTS.TICKET_REPLIED,
          title: `New Reply on Ticket #${p.ticketNumber}`,
          message: p.messagePreview,
          priority: 'normal',
          actionUrl: `/support/tickets/${p.ticketId}`,
          entityType: 'support_ticket',
          entityId: p.ticketId,
          templateName: 'support/ticket-reply',
          emailPayload,
          idempotencyKey: `support-reply:${p.messageId}`,
          correlationId: p.ticketId,
        });
      } else if (p.recipientEmail) {
        const rendered = renderEmailByTemplate('support/ticket-reply', emailPayload);
        await sendNotificationEmail({
          eventName: SUPPORT_EVENTS.TICKET_REPLIED,
          recipientEmail: p.recipientEmail,
          recipientRole: 'customer',
          templateName: 'support/ticket-reply',
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          payload: emailPayload,
          idempotencyKey: `support-reply-guest:${p.messageId}`,
          correlationId: p.ticketId,
        });
      }
    } else if (p.recipientUserId) {
      await dispatchMultiChannel({
        userId: p.recipientUserId,
        recipientRole: 'admin',
        category: 'support',
        eventName: SUPPORT_EVENTS.TICKET_REPLIED,
        title: `Customer Replied on #${p.ticketNumber}`,
        message: `${p.senderName}: ${p.messagePreview}`,
        priority: 'normal',
        actionUrl: `/admin/support/${p.ticketId}`,
        entityType: 'support_ticket',
        entityId: p.ticketId,
        idempotencyKey: `admin-support-reply:${p.messageId}`,
        correlationId: p.ticketId,
      });
    }
  };

  const handleSupportTicketStatusUpdated = async (
    event: IEvent<SupportTicketStatusUpdatedPayload>,
  ) => {
    const p = event.payload;
    if (!p.userId) return;
    await dispatchMultiChannel({
      userId: p.userId,
      recipientRole: 'customer',
      category: 'support',
      eventName: SUPPORT_EVENTS.TICKET_STATUS_UPDATED,
      title: `Ticket #${p.ticketNumber} Status: ${p.newStatus.replace(/_/g, ' ')}`,
      message: `Your support ticket "${p.subject}" is now ${p.newStatus.replace(/_/g, ' ')}.`,
      priority: 'normal',
      actionUrl: `/support/tickets/${p.ticketId}`,
      entityType: 'support_ticket',
      entityId: p.ticketId,
      idempotencyKey: `support-status:${p.ticketId}:${p.newStatus}:${Date.now()}`,
      correlationId: p.ticketId,
    });
  };

  const handleSupportTicketAssigned = async (event: IEvent<SupportTicketAssignedPayload>) => {
    const p = event.payload;
    await dispatchMultiChannel({
      userId: p.assignedAdminId,
      recipientRole: 'admin',
      category: 'support',
      eventName: SUPPORT_EVENTS.TICKET_ASSIGNED,
      title: `Assigned Support Ticket #${p.ticketNumber}`,
      message: `You were assigned ticket "${p.subject}" (${p.priority.toUpperCase()}).`,
      priority: p.priority === 'urgent' ? 'high' : 'normal',
      actionUrl: `/admin/support/${p.ticketId}`,
      entityType: 'support_ticket',
      entityId: p.ticketId,
      idempotencyKey: `support-assigned:${p.ticketId}:${p.assignedAdminId}:${Date.now()}`,
      correlationId: p.ticketId,
    });
  };

  const handleSupportTicketEscalated = async (event: IEvent<SupportTicketEscalatedPayload>) => {
    const p = event.payload;
    const admins = await resolveAdminRecipients();
    for (const admin of admins) {
      const dedupeKey = admin.userId || admin.email || 'admin';
      await dispatchMultiChannel({
        userId: admin.userId,
        recipientEmail: admin.email,
        recipientRole: 'admin',
        category: 'support',
        eventName: SUPPORT_EVENTS.TICKET_ESCALATED,
        title: `ESCALATED: Ticket #${p.ticketNumber}`,
        message: `${p.subject} — Reason: ${p.reason}`,
        priority: 'critical',
        actionUrl: `/admin/support/${p.ticketId}`,
        entityType: 'support_ticket',
        entityId: p.ticketId,
        templateName: 'support/ticket-escalated',
        emailPayload: {
          ticketNumber: p.ticketNumber,
          subject: p.subject,
          priority: p.priority,
          reason: p.reason,
          adminUrl: `${baseUrl}/admin/support/${p.ticketId}`,
        },
        idempotencyKey: `support-escalated:${p.ticketId}:${dedupeKey}`,
        correlationId: p.ticketId,
      });
    }
  };

  const handleSupportTicketResolved = async (event: IEvent<SupportTicketResolvedPayload>) => {
    const p = event.payload;
    const ticketUrl = `${baseUrl}/support/tickets/${p.ticketId}`;
    const emailPayload = {
      customerName: p.contactName,
      ticketNumber: p.ticketNumber,
      subject: p.subject,
      resolutionSummary: p.resolutionSummary,
      ticketUrl,
    };

    if (p.userId) {
      await dispatchMultiChannel({
        userId: p.userId,
        recipientEmail: p.contactEmail,
        recipientRole: 'customer',
        category: 'support',
        eventName: SUPPORT_EVENTS.TICKET_RESOLVED,
        title: `Support Ticket #${p.ticketNumber} Resolved`,
        message: p.resolutionSummary,
        priority: 'normal',
        actionUrl: `/support/tickets/${p.ticketId}`,
        entityType: 'support_ticket',
        entityId: p.ticketId,
        templateName: 'support/ticket-resolved',
        emailPayload,
        idempotencyKey: `support-resolved:${p.ticketId}`,
        correlationId: p.ticketId,
      });
    } else if (p.contactEmail) {
      const rendered = renderEmailByTemplate('support/ticket-resolved', emailPayload);
      await sendNotificationEmail({
        eventName: SUPPORT_EVENTS.TICKET_RESOLVED,
        recipientEmail: p.contactEmail,
        recipientRole: 'customer',
        templateName: 'support/ticket-resolved',
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        payload: emailPayload,
        idempotencyKey: `support-resolved-guest:${p.ticketId}`,
        correlationId: p.ticketId,
      });
    }
  };

  const EVENT_HANDLERS: Record<string, (event: IEvent<any>) => Promise<void>> = {
    [NOTIFICATION_EVENTS.USER_REGISTERED]: handleUserRegistered,
    [NOTIFICATION_EVENTS.VERIFICATION_REQUESTED]: handleVerificationRequested,
    [NOTIFICATION_EVENTS.PASSWORD_RESET_REQUESTED]: handlePasswordResetRequested,
    [NOTIFICATION_EVENTS.SECURITY_ALERT]: handleSecurityAlert,
    [NOTIFICATION_EVENTS.ORDER_PLACED]: handleOrderPlaced,
    [NOTIFICATION_EVENTS.SELLER_STATUS_UPDATED]: handleSellerStatusUpdated,
    [NOTIFICATION_EVENTS.ORDER_CANCELLED]: handleOrderCancelled,
    [NOTIFICATION_EVENTS.PAYMENT_SUCCEEDED]: handlePaymentSucceeded,
    [NOTIFICATION_EVENTS.PAYMENT_FAILED]: handlePaymentFailed,
    [NOTIFICATION_EVENTS.REFUND_INITIATED]: (e) =>
      handleRefundEvent(e, 'payments/refund-initiated'),
    [NOTIFICATION_EVENTS.REFUND_COMPLETED]: (e) =>
      handleRefundEvent(e, 'payments/refund-confirmation'),
    [NOTIFICATION_EVENTS.LOW_STOCK]: handleLowStock,
    [NOTIFICATION_EVENTS.SHOP_CREATED]: handleShopCreated,
    [NOTIFICATION_EVENTS.WEBHOOK_FAILED]: handleWebhookFailed,
    [NOTIFICATION_EVENTS.REFUND_EXCEPTION]: handleRefundException,
    [NOTIFICATION_EVENTS.RETURN_REQUESTED]: handleReturnRequested,
    [NOTIFICATION_EVENTS.RETURN_DECISION]: handleReturnDecision,
    [NOTIFICATION_EVENTS.REPLACEMENT_DISPATCHED]: handleReplacementDispatched,
    [NOTIFICATION_EVENTS.SETTLEMENT_REQUESTED]: handleSettlementRequested,
    [NOTIFICATION_EVENTS.SETTLEMENT_STATUS_UPDATED]: handleSettlementStatusUpdated,
    [NOTIFICATION_EVENTS.SETTLEMENT_COMPLETED]: handleSettlementCompleted,
    [NOTIFICATION_EVENTS.SHOP_VERIFICATION_UPDATED]: handleShopVerificationUpdated,
    [NOTIFICATION_EVENTS.SHOP_VERIFICATION_REQUESTED]: handleShopVerificationRequested,
    [NOTIFICATION_EVENTS.ORDER_DISPUTED]: handleOrderDisputed,
    [NOTIFICATION_EVENTS.DISPUTE_RESOLVED]: handleDisputeResolved,
    [NOTIFICATION_EVENTS.REVIEW_REMINDER]: handleReviewReminder,
    [NOTIFICATION_EVENTS.REVIEW_SUBMITTED]: handleReviewSubmitted,
    [NOTIFICATION_EVENTS.REVIEW_REPORTED]: handleReviewReported,
    [NOTIFICATION_EVENTS.REVIEW_MODERATED]: handleReviewModerated,
    [NOTIFICATION_EVENTS.PLATFORM_ALERT]: handlePlatformAlert,
    [NOTIFICATION_EVENTS.SHIPMENT_CREATED]: handleShipmentLifecycle,
    [NOTIFICATION_EVENTS.SHIPMENT_PICKUP_SCHEDULED]: handleShipmentLifecycle,
    [NOTIFICATION_EVENTS.SHIPMENT_IN_TRANSIT]: handleShipmentLifecycle,
    [NOTIFICATION_EVENTS.SHIPMENT_OUT_FOR_DELIVERY]: handleShipmentLifecycle,
    [NOTIFICATION_EVENTS.SHIPMENT_DELIVERY_FAILED]: handleShipmentLifecycle,
    [NOTIFICATION_EVENTS.SHIPMENT_DELIVERED]: handleShipmentLifecycle,
    [NOTIFICATION_EVENTS.SHIPMENT_RTO_INITIATED]: handleShipmentLifecycle,
    [NOTIFICATION_EVENTS.PRODUCT_BACK_IN_STOCK]: handleProductBackInStock,
    [NOTIFICATION_EVENTS.PRODUCT_PRICE_DROP]: handleProductPriceDrop,
    [SUPPORT_EVENTS.TICKET_CREATED]: handleSupportTicketCreated,
    [SUPPORT_EVENTS.TICKET_REPLIED]: handleSupportTicketReplied,
    [SUPPORT_EVENTS.TICKET_STATUS_UPDATED]: handleSupportTicketStatusUpdated,
    [SUPPORT_EVENTS.TICKET_ASSIGNED]: handleSupportTicketAssigned,
    [SUPPORT_EVENTS.TICKET_ESCALATED]: handleSupportTicketEscalated,
    [SUPPORT_EVENTS.TICKET_RESOLVED]: handleSupportTicketResolved,
  };

  const processEvent = async (event: IEvent<any>): Promise<void> => {
    const handler = EVENT_HANDLERS[event.eventName];
    if (!handler) return;
    await handler(event);
  };

  const handleWithOutboxFallback = async (event: IEvent<any>): Promise<void> => {
    try {
      await processEvent(event);
    } catch (err) {
      logger.error('NotificationOrchestrator failed processing event; enqueueing to outbox', err, {
        eventName: event.eventName,
      });
      if (outboxRepository) {
        await outboxRepository
          .enqueue({
            eventName: event.eventName,
            payload: (event.payload as Record<string, unknown>) || {},
          })
          .catch((enqueueErr) => {
            logger.error('Failed to enqueue failed notification event to outbox', enqueueErr);
          });
      }
    }
  };

  return {
    processEvent,

    registerSubscribers(eventBus: IEventBus): Array<() => void> {
      return Object.keys(EVENT_HANDLERS).map((eventName) =>
        eventBus.subscribe(eventName, handleWithOutboxFallback),
      );
    },
  };
};
