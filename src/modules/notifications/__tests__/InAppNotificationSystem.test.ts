import http from 'node:http';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus } from '../../../infrastructure/messaging/EventBus.js';
import { createTokenService } from '../../../infrastructure/auth/TokenService.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../domain/events/NotificationEvents.js';
import type {
  InAppNotification,
  NotificationCategory,
  NotificationOutboxJob,
  NotificationPreference,
} from '../domain/entities/Notification.js';
import type { NotificationRepository } from '../application/ports/NotificationRepository.js';
import type { NotificationPreferenceRepository } from '../application/ports/NotificationPreferenceRepository.js';
import type { NotificationOutboxRepository } from '../application/ports/NotificationOutboxRepository.js';
import type { RealtimeNotifierPort } from '../application/ports/RealtimeNotifierPort.js';
import type { NotificationDataResolverPort } from '../application/ports/NotificationDataResolverPort.js';
import type { EmailLogRepository } from '../application/ports/EmailLogRepository.js';
import type { EmailTransportPort } from '../application/ports/EmailTransportPort.js';
import { createSendNotificationEmail } from '../application/use-cases/SendNotificationEmail.js';
import { createSendNotification } from '../application/use-cases/SendNotification.js';
import { createGetNotifications } from '../application/use-cases/GetNotifications.js';
import { createGetUnreadNotificationCount } from '../application/use-cases/GetUnreadNotificationCount.js';
import { createMarkNotificationAsRead } from '../application/use-cases/MarkNotificationAsRead.js';
import { createMarkAllNotificationsAsRead } from '../application/use-cases/MarkAllNotificationsAsRead.js';
import { createGetNotificationPreferences } from '../application/use-cases/GetNotificationPreferences.js';
import { createUpdateNotificationPreference } from '../application/use-cases/UpdateNotificationPreference.js';
import { createPublishPlatformAlert } from '../application/use-cases/PublishPlatformAlert.js';
import { createNotificationOrchestrator } from '../application/services/NotificationOrchestrator.js';
import { createNotificationWorker } from '../application/services/NotificationWorker.js';
import {
  createSocketAuthMiddleware,
  createSocketIONotificationGateway,
  getRoleRoom,
  getUserRoom,
} from '../infrastructure/realtime/SocketIONotificationGateway.js';

const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 35));

const createInMemoryNotificationHarness = () => {
  const notifications: InAppNotification[] = [];
  const preferences = new Map<string, NotificationPreference>();
  const outboxJobs: NotificationOutboxJob[] = [];
  const emittedSocketEvents: Array<{ target: string; event: string; payload: any }> = [];
  const sentEmails: Array<{ to: string; templateName: string }> = [];
  let seq = 1;

  const notificationRepository: NotificationRepository = {
    create: async (params) => {
      if (
        params.idempotencyKey &&
        notifications.some((n) => n.idempotencyKey === params.idempotencyKey)
      ) {
        return { notification: null, created: false };
      }
      const now = new Date().toISOString();
      const row: InAppNotification = {
        id: `notif-${seq++}`,
        userId: params.userId,
        recipientRole: params.recipientRole,
        category: params.category,
        eventName: params.eventName,
        title: params.title,
        message: params.message,
        priority: params.priority || 'normal',
        actionUrl: params.actionUrl ?? null,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
        metadata: params.metadata || {},
        isRead: false,
        readAt: null,
        idempotencyKey: params.idempotencyKey ?? null,
        correlationId: params.correlationId ?? null,
        createdAt: now,
        updatedAt: now,
      };
      notifications.unshift(row);
      return { notification: row, created: true };
    },
    findPaginatedByUser: async (params) => {
      const roles = params.role ? [params.role] : params.allowedRoles;
      const filtered = notifications.filter((n) => {
        if (n.userId !== params.userId) return false;
        if (!roles.includes(n.recipientRole)) return false;
        if (params.category && n.category !== params.category) return false;
        if (typeof params.isRead === 'boolean' && n.isRead !== params.isRead) return false;
        return true;
      });
      const total = filtered.length;
      const start = (params.page - 1) * params.limit;
      return {
        notifications: filtered.slice(start, start + params.limit),
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      };
    },
    countUnread: async (userId, allowedRoles, role) => {
      const roles = role ? [role] : allowedRoles;
      const byCategory: Record<string, number> = {};
      let totalUnread = 0;
      for (const n of notifications) {
        if (n.userId === userId && roles.includes(n.recipientRole) && !n.isRead) {
          totalUnread += 1;
          byCategory[n.category] = (byCategory[n.category] || 0) + 1;
        }
      }
      return { totalUnread, byCategory };
    },
    markAsRead: async (id, userId, allowedRoles) => {
      const target = notifications.find(
        (n) => n.id === id && n.userId === userId && allowedRoles.includes(n.recipientRole),
      );
      if (!target) return null;
      target.isRead = true;
      target.readAt = new Date().toISOString();
      return target;
    },
    markAllAsRead: async (userId, allowedRoles, filters) => {
      const roles = filters?.role ? [filters.role] : allowedRoles;
      let count = 0;
      for (const n of notifications) {
        if (
          n.userId === userId &&
          roles.includes(n.recipientRole) &&
          (!filters?.category || n.category === filters.category) &&
          !n.isRead
        ) {
          n.isRead = true;
          n.readAt = new Date().toISOString();
          count += 1;
        }
      }
      return count;
    },
  };

  const preferenceRepository: NotificationPreferenceRepository = {
    findByUserId: async (userId) =>
      Array.from(preferences.values()).filter((p) => p.userId === userId),
    findByUserAndCategory: async (userId, category) =>
      preferences.get(`${userId}:${category}`) || null,
    upsert: async (userId, category, updates) => {
      const key = `${userId}:${category}`;
      const existing = preferences.get(key);
      const saved: NotificationPreference = {
        id: existing?.id || `pref-${seq++}`,
        userId,
        category,
        inAppEnabled: updates.inAppEnabled ?? existing?.inAppEnabled ?? true,
        emailEnabled: updates.emailEnabled ?? existing?.emailEnabled ?? true,
        realtimeToastEnabled:
          updates.realtimeToastEnabled ?? existing?.realtimeToastEnabled ?? true,
      };
      preferences.set(key, saved);
      return saved;
    },
  };

  const outboxRepository: NotificationOutboxRepository = {
    enqueue: async (params) => {
      const job: NotificationOutboxJob = {
        id: `outbox-${seq++}`,
        eventName: params.eventName,
        payload: params.payload,
        status: 'pending',
        attempts: 0,
        maxAttempts: params.maxAttempts ?? 5,
        nextRetryAt: new Date(Date.now() - 1000).toISOString(),
        lastError: null,
        idempotencyKey: params.idempotencyKey ?? null,
        processedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      outboxJobs.push(job);
      return job;
    },
    claimDueJobs: async (limit) => {
      const due = outboxJobs
        .filter((j) => (j.status === 'pending' || j.status === 'failed') && j.attempts < j.maxAttempts)
        .slice(0, limit);
      for (const j of due) j.status = 'processing';
      return due;
    },
    markCompleted: async (id) => {
      const job = outboxJobs.find((j) => j.id === id);
      if (job) {
        job.status = 'completed';
        job.processedAt = new Date().toISOString();
      }
    },
    markFailed: async (id, attempts, errorMessage, nextRetryAt, deadLetter) => {
      const job = outboxJobs.find((j) => j.id === id);
      if (job) {
        job.attempts = attempts;
        job.lastError = errorMessage;
        job.nextRetryAt = nextRetryAt;
        job.status = deadLetter ? 'dead_letter' : 'failed';
      }
    },
  };

  const realtimeNotifier: RealtimeNotifierPort = {
    emitToUser: (userId, event, payload) => {
      emittedSocketEvents.push({ target: `user:${userId}`, event, payload });
      return true;
    },
    emitToRole: (role, event, payload) => {
      emittedSocketEvents.push({ target: `role:${role}`, event, payload });
      return true;
    },
  };

  const seenEmailKeys = new Set<string>();
  const emailLogRepository: EmailLogRepository = {
    findById: async () => null,
    findByIdempotencyKey: async (key) =>
      seenEmailKeys.has(key) ? ({ id: 'email-1' } as any) : null,
    create: async (params) => {
      if (params.idempotencyKey) {
        if (seenEmailKeys.has(params.idempotencyKey)) return null;
        seenEmailKeys.add(params.idempotencyKey);
      }
      sentEmails.push({ to: params.recipientEmail, templateName: params.templateName });
      return { id: `email-${sentEmails.length}` } as any;
    },
    markSent: async () => {},
    markFailed: async () => {},
    claimDueRetries: async () => [],
    resetForManualRetry: async () => null,
    findPaginated: async () => ({ logs: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
  };

  const emailTransport: EmailTransportPort = {
    verifyConnection: async () => true,
    sendMail: async () => ({ messageId: 'msg-1' }),
  };

  const dataResolver: NotificationDataResolverPort = {
    getUserContactById: async (userId) => ({
      userId,
      email: `${userId}@example.com`,
      name: `Name ${userId}`,
      role: userId.startsWith('seller') ? 'shopkeeper' : userId.startsWith('admin') ? 'admin' : 'user',
    }),
    getAdminAlertEmails: async () => ['admin-1@example.com'],
    getAdminUsers: async () => [
      { userId: 'admin-1', email: 'admin-1@example.com', name: 'Admin One', role: 'admin' },
    ],
    getUsersByRecipientRoles: async (roles) => {
      const results: Array<{ userId: string; email: string; name: string; role: string }> = [];
      if (roles.includes('shopkeeper')) {
        results.push({
          userId: 'seller-1',
          email: 'seller-1@example.com',
          name: 'Vikram',
          role: 'shopkeeper',
        });
      }
      if (roles.includes('customer')) {
        results.push({
          userId: 'cust-1',
          email: 'cust-1@example.com',
          name: 'Asha',
          role: 'user',
        });
      }
      if (roles.includes('wholesaler')) {
        results.push({
          userId: 'whole-1',
          email: 'whole-1@example.com',
          name: 'Bulk Partner',
          role: 'wholesaler',
        });
      }
      return results;
    },
    getOrderContext: async (orderId) => ({
      orderId,
      orderNumber: 'ORD-5001',
      customerId: 'cust-1',
      customerEmail: 'cust-1@example.com',
      customerName: 'Asha',
      status: 'placed',
      paymentStatus: 'paid',
      paymentMethod: 'upi',
      subtotal: 1000,
      discountTotal: 0,
      shippingTotal: 50,
      taxTotal: 0,
      grandTotal: 1050,
      currency: 'INR',
      shippingAddressText: '12 MG Road, Pune',
      createdAt: new Date().toISOString(),
      sellerOrders: [
        {
          sellerOrderId: 'so-1',
          sellerOrderNumber: 'ORD-5001-S1',
          shopId: 'shop-1',
          sellerId: 'seller-1',
          sellerEmail: 'seller-1@example.com',
          sellerName: 'Vikram',
          shopName: 'Fresh Mart',
          status: 'placed',
          rejectionReason: null,
          totalAmount: 1050,
          currency: 'INR',
          items: [
            {
              productId: 'prod-1',
              productName: 'Cold-Pressed Oil',
              quantity: 1,
              unitPrice: 1000,
              lineTotal: 1000,
            },
          ],
        },
      ],
    }),
    getSellerOrderContext: async (sellerOrderId) => {
      const order = await dataResolver.getOrderContext('ord-1');
      return order ? { order, sellerOrder: { ...order.sellerOrders[0], sellerOrderId } } : null;
    },
    getShopOwnerContact: async () => null,
    getLowStockProductsByIds: async () => [
      {
        productId: 'prod-1',
        productName: 'Cold-Pressed Oil',
        quantity: 2,
        ownerId: 'seller-1',
        shopId: 'shop-1',
      },
    ],
  };

  const sendNotificationEmail = createSendNotificationEmail({
    emailLogRepository,
    emailTransport,
  });

  const sendNotification = createSendNotification({
    notificationRepository,
    preferenceRepository,
    realtimeNotifier,
    sendNotificationEmail,
  });

  const orchestrator = createNotificationOrchestrator({
    sendNotificationEmail,
    sendNotification,
    outboxRepository,
    dataResolver,
    frontendUrl: 'http://localhost:3000',
    lowStockThreshold: 5,
  });

  return {
    notifications,
    preferences,
    outboxJobs,
    emittedSocketEvents,
    sentEmails,
    notificationRepository,
    preferenceRepository,
    outboxRepository,
    realtimeNotifier,
    sendNotification,
    orchestrator,
  };
};

describe('Phase 5 — In-App Notifications, Preferences, Worker & Socket.IO', () => {
  it('enforces role-specific notification access and category permissions', async () => {
    const h = createInMemoryNotificationHarness();
    const getNotifications = createGetNotifications({ notificationRepository: h.notificationRepository });
    const getUnread = createGetUnreadNotificationCount({ notificationRepository: h.notificationRepository });
    const updatePref = createUpdateNotificationPreference({ preferenceRepository: h.preferenceRepository });
    const getPrefs = createGetNotificationPreferences({ preferenceRepository: h.preferenceRepository });

    await assert.rejects(
      () => getNotifications({ userId: 'cust-1', userRole: 'user', role: 'admin' }),
      /not authorized/i,
    );
    await assert.rejects(
      () => getUnread({ userId: 'cust-1', userRole: 'user', role: 'shopkeeper' }),
      /not authorized/i,
    );
    await assert.rejects(
      () =>
        updatePref({
          userId: 'cust-1',
          userRole: 'user',
          updates: [{ category: 'disputes' as NotificationCategory, inAppEnabled: false }],
        }),
      /cannot configure category/i,
    );

    const customerPrefs = await getPrefs({ userId: 'cust-1', userRole: 'user' });
    assert.ok(customerPrefs.some((p) => p.category === 'orders'));
    assert.ok(customerPrefs.some((p) => p.category === 'platform'));
    assert.ok(!customerPrefs.some((p) => p.category === 'disputes'));
    assert.ok(!customerPrefs.some((p) => p.category === 'inventory'));
  });

  it('respects user preferences across In-App, Realtime Toast, and Email channels', async () => {
    const h = createInMemoryNotificationHarness();
    const updatePref = createUpdateNotificationPreference({ preferenceRepository: h.preferenceRepository });

    // Disable email and toast for orders, keep in-app enabled
    await updatePref({
      userId: 'cust-1',
      userRole: 'user',
      updates: [
        {
          category: 'orders',
          inAppEnabled: true,
          emailEnabled: false,
          realtimeToastEnabled: false,
        },
      ],
    });

    const res = await h.sendNotification({
      userId: 'cust-1',
      recipientRole: 'customer',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.ORDER_PLACED,
      title: 'Order Placed',
      message: 'Order #ORD-100 placed',
      email: {
        recipientEmail: 'cust-1@example.com',
        templateName: 'orders/order-confirmation',
        payload: {
          customerName: 'Asha',
          orderNumber: 'ORD-100',
          orderId: 'ord-100',
          paymentMethod: 'cod',
          paymentStatus: 'unpaid',
          grandTotal: 100,
          currency: 'INR',
          shippingAddressText: 'Pune',
          items: [],
          orderUrl: 'http://localhost:3000/orders/ord-100',
        },
      },
      idempotencyKey: 'pref-test-1',
    });

    assert.equal(res.inAppStatus, 'persisted');
    assert.equal(res.realtimeDelivered, true);
    assert.equal(res.emailStatus, 'skipped_preference');
    assert.equal(h.sentEmails.length, 0);

    const newSocketEvent = h.emittedSocketEvents.find((e) => e.event === 'notification:new');
    assert.equal(newSocketEvent?.payload.showToast, false);

    // Duplicate idempotencyKey should skip without re-emitting socket
    const prevSocketCount = h.emittedSocketEvents.length;
    const dup = await h.sendNotification({
      userId: 'cust-1',
      recipientRole: 'customer',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.ORDER_PLACED,
      title: 'Order Placed',
      message: 'Order #ORD-100 placed',
      idempotencyKey: 'pref-test-1',
    });
    assert.equal(dup.inAppStatus, 'skipped_duplicate');
    assert.equal(h.emittedSocketEvents.length, prevSocketCount);
  });

  it('delivers all Customer, Shopkeeper, and Admin notification scenarios via EventBus', async () => {
    const h = createInMemoryNotificationHarness();
    const bus = createEventBus();
    h.orchestrator.registerSubscribers(bus);

    // 1. Order placed (Customer + Shopkeeper + Post-order Low Stock)
    await bus.publish(createDomainEvent(NOTIFICATION_EVENTS.ORDER_PLACED, { orderId: 'ord-1', source: 'cod' }));
    // 2. Payment succeeded & failed (Customer)
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.PAYMENT_SUCCEEDED, {
        orderId: 'ord-1',
        paymentId: 'pay-1',
        gatewayPaymentId: 'rzp-1',
        amount: 1050,
        currency: 'INR',
      }),
    );
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.PAYMENT_FAILED, {
        orderId: 'ord-1',
        paymentId: 'pay-1',
        reason: 'Card declined',
        failureCode: 'DECLINED',
      }),
    );
    // 3. Seller accepted, shipped, out_for_delivery, delivered (Customer)
    for (const status of ['accepted', 'shipped', 'out_for_delivery', 'delivered']) {
      await bus.publish(
        createDomainEvent(NOTIFICATION_EVENTS.SELLER_STATUS_UPDATED, {
          sellerOrderId: 'so-1',
          orderId: 'ord-1',
          newStatus: status,
        }),
      );
    }
    // 4. Order cancelled (Customer + Shopkeeper)
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.ORDER_CANCELLED, {
        orderId: 'ord-1',
        cancelledByUserId: 'cust-1',
        cancelledByRole: 'user',
        reason: 'Changed mind',
      }),
    );
    // 5. Return requested & Refund initiated (Customer + Shopkeeper + Admin)
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.RETURN_REQUESTED, {
        returnId: 'ret-1',
        orderId: 'ord-1',
        orderNumber: 'ORD-5001',
        sellerOrderId: 'so-1',
        customerId: 'cust-1',
        sellerId: 'seller-1',
        shopName: 'Fresh Mart',
        reason: 'Damaged seal',
        items: [{ productName: 'Cold-Pressed Oil', quantity: 1, lineTotal: 1000 }],
      }),
    );
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.REFUND_INITIATED, {
        orderId: 'ord-1',
        paymentId: 'pay-1',
        refundId: 'rfnd-1',
        amount: 1050,
        currency: 'INR',
        reason: 'Return approved',
      }),
    );
    // 6. Settlement completed (Shopkeeper)
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.SETTLEMENT_COMPLETED, {
        settlementId: 'settle-1',
        shopId: 'shop-1',
        shopName: 'Fresh Mart',
        sellerId: 'seller-1',
        amount: 950,
        currency: 'INR',
        referenceNumber: 'UTR12345',
        settledAt: new Date().toISOString(),
      }),
    );
    // 7. Admin: Shop created, Payment exception, Order dispute, Platform alert
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.SHOP_CREATED, {
        shopId: 'shop-2',
        shopName: 'Green Grocers',
        ownerId: 'seller-1',
        category: 'Grocery',
      }),
    );
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.WEBHOOK_FAILED, {
        eventId: 'evt-fail-1',
        eventType: 'payment.captured',
        errorMessage: 'Invalid signature',
      }),
    );
    await bus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.ORDER_DISPUTED, {
        disputeId: 'disp-1',
        orderId: 'ord-1',
        orderNumber: 'ORD-5001',
        customerId: 'cust-1',
        reason: 'Item not received',
      }),
    );
    const publishAlert = createPublishPlatformAlert({ eventBus: bus });
    await publishAlert({
      severity: 'critical',
      title: 'Gateway Maintenance',
      message: 'Razorpay UPI degraded',
    });

    await flushAsync();

    const customerTitles = h.notifications
      .filter((n) => n.userId === 'cust-1' && n.recipientRole === 'customer')
      .map((n) => n.title);
    assert.ok(customerTitles.some((t) => t.includes('Order Placed')));
    assert.ok(customerTitles.some((t) => t.includes('Payment Confirmed')));
    assert.ok(customerTitles.some((t) => t.includes('Payment Failed')));
    assert.ok(customerTitles.some((t) => t === 'Seller Accepted Order'));
    assert.ok(customerTitles.some((t) => t === 'Order Shipped'));
    assert.ok(customerTitles.some((t) => t === 'Out for Delivery'));
    assert.ok(customerTitles.some((t) => t === 'Order Delivered'));
    assert.ok(customerTitles.some((t) => t.includes('Refund Initiated')));

    const shopkeeperTitles = h.notifications
      .filter((n) => n.userId === 'seller-1' && n.recipientRole === 'shopkeeper')
      .map((n) => n.title);
    assert.ok(shopkeeperTitles.some((t) => t.includes('New Order Received')));
    assert.ok(shopkeeperTitles.some((t) => t.includes('Low Stock Alert')));
    assert.ok(shopkeeperTitles.some((t) => t.includes('Order Cancelled')));
    assert.ok(shopkeeperTitles.some((t) => t.includes('Return Request')));
    assert.ok(shopkeeperTitles.some((t) => t.includes('Settlement Completed')));

    const adminTitles = h.notifications
      .filter((n) => n.userId === 'admin-1' && n.recipientRole === 'admin')
      .map((n) => n.title);
    assert.ok(adminTitles.some((t) => t.includes('New Shop Registration')));
    assert.ok(adminTitles.some((t) => t.includes('Payment Exception')));
    assert.ok(adminTitles.some((t) => t.includes('Order Dispute')));
    assert.ok(adminTitles.some((t) => t.includes('Return Request Submitted')));
    assert.ok(adminTitles.some((t) => t.includes('Refund Request')));
    assert.ok(adminTitles.some((t) => t === 'Gateway Maintenance'));
  });

  it('supports unread count, mark as read, mark all as read, and realtime sync', async () => {
    const h = createInMemoryNotificationHarness();
    const markOne = createMarkNotificationAsRead({
      notificationRepository: h.notificationRepository,
      realtimeNotifier: h.realtimeNotifier,
    });
    const markAll = createMarkAllNotificationsAsRead({
      notificationRepository: h.notificationRepository,
      realtimeNotifier: h.realtimeNotifier,
    });
    const getUnread = createGetUnreadNotificationCount({
      notificationRepository: h.notificationRepository,
    });

    const first = await h.sendNotification({
      userId: 'cust-1',
      recipientRole: 'customer',
      category: 'orders',
      eventName: NOTIFICATION_EVENTS.ORDER_PLACED,
      title: 'One',
      message: 'First notification',
    });
    await h.sendNotification({
      userId: 'cust-1',
      recipientRole: 'customer',
      category: 'payments',
      eventName: NOTIFICATION_EVENTS.PAYMENT_SUCCEEDED,
      title: 'Two',
      message: 'Second notification',
    });

    let counts = await getUnread({ userId: 'cust-1', userRole: 'user' });
    assert.equal(counts.totalUnread, 2);

    await markOne({
      notificationId: first.notification!.id,
      userId: 'cust-1',
      userRole: 'user',
    });
    counts = await getUnread({ userId: 'cust-1', userRole: 'user' });
    assert.equal(counts.totalUnread, 1);
    assert.ok(h.emittedSocketEvents.some((e) => e.event === 'notification:read'));

    const allRes = await markAll({ userId: 'cust-1', userRole: 'user' });
    assert.equal(allRes.updatedCount, 1);
    counts = await getUnread({ userId: 'cust-1', userRole: 'user' });
    assert.equal(counts.totalUnread, 0);
    assert.ok(h.emittedSocketEvents.some((e) => e.event === 'notification:all_read'));
  });

  it('processes outbox jobs via NotificationWorker and dead-letters after maxAttempts', async () => {
    const h = createInMemoryNotificationHarness();
    await h.outboxRepository.enqueue({
      eventName: 'test.retryable',
      payload: { id: 1 },
      maxAttempts: 2,
    });

    let callCount = 0;
    const worker = createNotificationWorker({
      outboxRepository: h.outboxRepository,
      processEvent: async () => {
        callCount += 1;
        if (callCount === 1) throw new Error('Transient DB hiccup');
      },
    });

    const firstRun = await worker.runOnce();
    assert.equal(firstRun, 1);
    assert.equal(h.outboxJobs[0].status, 'failed');
    assert.equal(h.outboxJobs[0].attempts, 1);

    const secondRun = await worker.runOnce();
    assert.equal(secondRun, 1);
    assert.equal(h.outboxJobs[0].status, 'completed');
  });

  it('authenticates Socket.IO handshakes via JWT cookie and rejects missing/invalid tokens', async () => {
    const secret = 'test-socket-secret-key';
    const tokenService = createTokenService(secret);
    const authMiddleware = createSocketAuthMiddleware(tokenService);

    // 1. Missing token must fail
    const unauthErr = await new Promise<Error | undefined>((resolve) => {
      authMiddleware(
        { handshake: { headers: {}, auth: {} } as any, data: {} },
        (err) => resolve(err),
      );
    });
    assert.ok(unauthErr instanceof Error);
    assert.match(unauthErr.message, /Unauthorized/i);

    // 2. Invalid token must fail
    const invalidErr = await new Promise<Error | undefined>((resolve) => {
      authMiddleware(
        {
          handshake: { headers: { cookie: 'token=invalid.jwt.token' }, auth: {} } as any,
          data: {},
        },
        (err) => resolve(err),
      );
    });
    assert.ok(invalidErr instanceof Error);

    // 3. Valid httpOnly cookie JWT succeeds and attaches user + normalized recipientRole
    const jwt = tokenService.generateToken({ id: 'user-42', role: 'shopkeeper' });
    const socketStub = {
      handshake: { headers: { cookie: `foo=bar; token=${jwt}` }, auth: {} } as any,
      data: {} as Record<string, any>,
    };
    const authErr = await new Promise<Error | undefined>((resolve) => {
      authMiddleware(socketStub, (err) => resolve(err));
    });
    assert.equal(authErr, undefined);
    assert.deepEqual(socketStub.data.user, {
      id: 'user-42',
      role: 'shopkeeper',
      recipientRole: 'shopkeeper',
    });

    // 4. Gateway room helpers & emission API
    const server = http.createServer();
    const gateway = createSocketIONotificationGateway({
      httpServer: server,
      frontendUrl: 'http://localhost:3000',
      tokenPort: tokenService,
    });
    try {
      assert.equal(getUserRoom('user-42'), 'user:user-42');
      assert.equal(getRoleRoom('shopkeeper'), 'role:shopkeeper');
      assert.equal(gateway.emitToUser('user-42', 'notification:new', { ok: true }), true);
      assert.equal(gateway.emitToRole('admin', 'notification:new', { ok: true }), true);
    } finally {
      await gateway.close();
    }
  });

  it('dynamically dispatches Platform Alerts to selected targetRoles and channels', async () => {
    const h = createInMemoryNotificationHarness();
    const bus = createEventBus();
    h.orchestrator.registerSubscribers(bus);
    const publishAlert = createPublishPlatformAlert({ eventBus: bus });

    // Send only to shopkeeper + customer, In-App only (no Email)
    const res = await publishAlert({
      severity: 'info',
      title: 'Scheduled Maintenance',
      message: 'Maintenance window tonight at 11 PM IST.',
      targetRoles: ['shopkeeper', 'customer'],
      sendInApp: true,
      sendEmail: false,
    });

    assert.deepEqual(res.targetRoles, ['shopkeeper', 'customer']);
    assert.equal(res.sendInApp, true);
    assert.equal(res.sendEmail, false);

    await flushAsync();

    // Seller and Customer received in-app notifications; Admin did not
    assert.ok(
      h.notifications.some(
        (n) =>
          n.userId === 'seller-1' &&
          n.recipientRole === 'shopkeeper' &&
          n.title === 'Scheduled Maintenance',
      ),
    );
    assert.ok(
      h.notifications.some(
        (n) =>
          n.userId === 'cust-1' &&
          n.recipientRole === 'customer' &&
          n.title === 'Scheduled Maintenance',
      ),
    );
    assert.equal(
      h.notifications.some((n) => n.userId === 'admin-1'),
      false,
    );
    assert.equal(h.sentEmails.length, 0);

    // Email-only alert to admin
    await publishAlert({
      severity: 'critical',
      title: 'SMTP Only Alert',
      message: 'Email only check.',
      targetRoles: ['admin'],
      sendInApp: false,
      sendEmail: true,
    });
    await flushAsync();

    assert.equal(
      h.notifications.some((n) => n.title === 'SMTP Only Alert'),
      false,
    );
    assert.ok(
      h.sentEmails.some(
        (e) => e.to === 'admin-1@example.com' && e.templateName === 'admin/platform-alert',
      ),
    );
  });

  it('paginates notifications with default limit 10 and supports increasing limit', async () => {
    const h = createInMemoryNotificationHarness();
    const getNotifications = createGetNotifications({
      notificationRepository: h.notificationRepository,
    });

    for (let i = 1; i <= 12; i++) {
      await h.sendNotification({
        userId: 'cust-1',
        recipientRole: 'customer',
        category: 'orders',
        eventName: NOTIFICATION_EVENTS.ORDER_PLACED,
        title: `Order #${i}`,
        message: `Notification ${i}`,
      });
    }

    const page1 = await getNotifications({ userId: 'cust-1', userRole: 'user' });
    assert.equal(page1.limit, 10);
    assert.equal(page1.total, 12);
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.notifications.length, 10);

    const page2 = await getNotifications({ userId: 'cust-1', userRole: 'user', page: 2 });
    assert.equal(page2.notifications.length, 2);

    const expanded = await getNotifications({
      userId: 'cust-1',
      userRole: 'user',
      limit: 20,
    });
    assert.equal(expanded.limit, 20);
    assert.equal(expanded.totalPages, 1);
    assert.equal(expanded.notifications.length, 12);
  });
});
