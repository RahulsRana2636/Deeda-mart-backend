import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus } from '../../../infrastructure/messaging/EventBus.js';
import { createNotificationOrchestrator } from '../application/services/NotificationOrchestrator.js';
import { createSendNotificationEmail } from '../application/use-cases/SendNotificationEmail.js';
import type { EmailLogRepository } from '../application/ports/EmailLogRepository.js';
import type { EmailTransportPort } from '../application/ports/EmailTransportPort.js';
import type { NotificationDataResolverPort } from '../application/ports/NotificationDataResolverPort.js';
import { createCreateOrder } from '../../orders/application/use-cases/CreateOrder.js';
import { createUpdateOrderStatus } from '../../orders/application/use-cases/UpdateOrderStatus.js';
import { createCancelOrder } from '../../orders/application/use-cases/CancelOrder.js';
import { createRegisterUser } from '../../auth/application/use-cases/RegisterUser.js';
import { createCreateShop } from '../../shops/application/use-cases/CreateShop.js';
import { createHandlePaymentWebhook } from '../../payments/application/use-cases/HandlePaymentWebhook.js';
import type { OrderRepository } from '../../orders/application/ports/OrderRepository.js';
import type { UserRepository } from '../../users/application/ports/UserRepository.js';
import type { ShopRepository } from '../../shops/application/ports/ShopRepository.js';

const flushAsyncEvents = () => new Promise((resolve) => setTimeout(resolve, 25));

describe('Email Notification System — End-to-End Business Event Wiring', () => {
  const setup = (failSmtp = false) => {
    const sentEmails: Array<{ to: string; subject: string; templateName?: string }> = [];
    const seenKeys = new Set<string>();
    const bus = createEventBus();

    const emailLogRepository: EmailLogRepository = {
      findById: async () => null,
      findByIdempotencyKey: async (key) => (seenKeys.has(key) ? ({ id: 'existing' } as any) : null),
      create: async (params) => {
        if (params.idempotencyKey) {
          if (seenKeys.has(params.idempotencyKey)) return null;
          seenKeys.add(params.idempotencyKey);
        }
        sentEmails.push({
          to: params.recipientEmail,
          subject: params.subject,
          templateName: params.templateName,
        });
        return { id: `log-${sentEmails.length}` } as any;
      },
      markSent: async () => {},
      markFailed: async () => {},
      claimDueRetries: async () => [],
      resetForManualRetry: async () => null,
      findPaginated: async () => ({ logs: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    };

    const emailTransport: EmailTransportPort = {
      verifyConnection: async () => !failSmtp,
      sendMail: async () => {
        if (failSmtp) throw new Error('Simulated SMTP outage');
        return { messageId: 'smtp-msg-1' };
      },
    };

    const dataResolver: NotificationDataResolverPort = {
      getUserContactById: async (userId) => ({
        userId,
        email: `${userId}@example.com`,
        name: `User ${userId}`,
        role: userId.includes('seller') ? 'shopkeeper' : 'user',
      }),
      getAdminAlertEmails: async () => ['admin@deedamart.com'],
      getAdminUsers: async () => [
        { userId: 'admin-1', email: 'admin@deedamart.com', name: 'Admin', role: 'admin' },
      ],
      getOrderContext: async (orderId) => ({
        orderId,
        orderNumber: 'ORD-2026-001',
        customerId: 'cust-1',
        customerEmail: 'customer@example.com',
        customerName: 'Asha',
        status: 'placed',
        paymentStatus: orderId.includes('online') ? 'paid' : 'unpaid',
        paymentMethod: orderId.includes('online') ? 'upi' : 'cod',
        subtotal: 500,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        grandTotal: 550,
        currency: 'INR',
        shippingAddressText: '12 MG Road, Pune',
        createdAt: new Date().toISOString(),
        sellerOrders: [
          {
            sellerOrderId: 'so-1',
            sellerOrderNumber: 'ORD-2026-001-S01',
            shopId: 'shop-1',
            sellerId: 'seller-1',
            sellerEmail: 'seller@example.com',
            sellerName: 'Vikram',
            shopName: 'Fresh Mart',
            status: 'placed',
            rejectionReason: null,
            totalAmount: 550,
            currency: 'INR',
            items: [{ productId: 'prod-1', productName: 'Organic Honey', quantity: 1, unitPrice: 500, lineTotal: 500 }],
          },
        ],
      }),
      getSellerOrderContext: async (sellerOrderId) => {
        const order = await dataResolver.getOrderContext('ord-cod-1');
        return order ? { order, sellerOrder: { ...order.sellerOrders[0], sellerOrderId } } : null;
      },
      getShopOwnerContact: async () => null,
      getLowStockProductsByIds: async () => [
        {
          productId: 'prod-1',
          productName: 'Organic Honey',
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

    const orchestrator = createNotificationOrchestrator({
      sendNotificationEmail,
      dataResolver,
      frontendUrl: 'http://localhost:3000',
      lowStockThreshold: 5,
    });
    orchestrator.registerSubscribers(bus);

    return { bus, sentEmails };
  };

  it('COD order sends confirmation, shop new-order, and low-stock alert; SMTP failure does not break CreateOrder', async () => {
    const { bus, sentEmails } = setup(true);

    const orderRepo = {
      createOrderAtomically: async () => ({
        orderId: 'ord-cod-1',
        orderNumber: 'ORD-2026-001',
        status: 'placed',
        paymentStatus: 'unpaid',
        paymentMethod: 'cod',
        currency: 'INR',
        subtotal: 500,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        grandTotal: 550,
        createdAt: new Date().toISOString(),
        isIdempotentReplay: false,
      }),
    } as unknown as OrderRepository;

    const createOrder = createCreateOrder({ orderRepository: orderRepo, eventBus: bus });
    const order = await createOrder({
      userId: 'cust-1',
      shippingAddressId: 'addr-1',
      idempotencyKey: 'idem-key-1234',
      paymentMethod: 'cod',
    });

    assert.equal(order.status, 'placed');
    await flushAsyncEvents();

    const templates = sentEmails.map((e) => e.templateName);
    assert.ok(templates.includes('orders/order-confirmation'));
    assert.ok(templates.includes('shops/new-order'));
    assert.ok(templates.includes('shops/low-stock'));
  });

  it('Online pending_payment CreateOrder waits for webhook confirmation before emailing', async () => {
    const { bus, sentEmails } = setup(false);

    const orderRepo = {
      createOrderAtomically: async () => ({
        orderId: 'ord-online-1',
        orderNumber: 'ORD-2026-001',
        status: 'pending_payment',
        paymentStatus: 'unpaid',
        paymentMethod: 'upi',
        currency: 'INR',
        subtotal: 500,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        grandTotal: 550,
        createdAt: new Date().toISOString(),
        isIdempotentReplay: false,
      }),
    } as unknown as OrderRepository;

    const createOrder = createCreateOrder({ orderRepository: orderRepo, eventBus: bus });
    await createOrder({
      userId: 'cust-1',
      shippingAddressId: 'addr-1',
      idempotencyKey: 'idem-key-5678',
      paymentMethod: 'upi',
    });
    await flushAsyncEvents();

    assert.equal(sentEmails.length, 0);

    const handleWebhook = createHandlePaymentWebhook({
      paymentRepository: {
        findWebhookEvent: async () => null,
        recordWebhookEvent: async (e: any) => ({ ...e, id: 'wh-1' }) as any,
        findAttemptByGatewayOrderId: async () => ({
          id: 'att-1',
          paymentId: 'pay-1',
          gatewayOrderId: 'order_rzp_1',
          status: 'created',
        }) as any,
        findPaymentById: async () => ({
          id: 'pay-1',
          orderId: 'ord-online-1',
          amount: 550,
          currency: 'INR',
          status: 'pending',
          paymentMethod: 'upi',
        }) as any,
        confirmPaymentAtomically: async () => ({
          success: true,
          isIdempotentReplay: false,
          isOverpayment: false,
          orderStatus: 'placed',
          transactionId: 'tx-1',
          paidAt: '2026-11-30T10:00:00Z',
        }) as any,
        updateWebhookEventStatus: async () => {},
      } as any,
      paymentGateway: {
        verifyWebhookSignature: () => true,
        parseWebhookEvent: () => ({
          eventId: 'evt_paid_1',
          eventType: 'payment.captured',
          gatewayOrderId: 'order_rzp_1',
          gatewayPaymentId: 'pay_rzp_1',
          amount: 550,
          currency: 'INR',
          method: 'upi',
          payload: {},
        }),
      } as any,
      orderPaymentPort: {
        getOrderForPayment: async () => ({}) as any,
        confirmOrderPayment: async () => {},
        failOrderPayment: async () => {},
      },
      eventBus: bus,
    });

    await handleWebhook({
      rawBody: '{}',
      signatureHeader: 'a'.repeat(64),
    });
    await flushAsyncEvents();

    const templates = sentEmails.map((e) => e.templateName);
    assert.ok(templates.includes('payments/payment-success'));
    assert.ok(templates.includes('orders/order-confirmation'));
    assert.ok(templates.includes('shops/new-order'));
  });

  it('RegisterUser, CreateShop, UpdateOrderStatus, CancelOrder, and Webhook Failure notify expected recipients', async () => {
    const { bus, sentEmails } = setup(false);

    const registerUser = createRegisterUser({
      userRepository: {
        findByEmail: async () => null,
        createUser: async (u: any) => ({ id: 'u-100', email: u.email, role: u.role }) as any,
        createProfile: async (p: any) => p as any,
      } as unknown as UserRepository,
      passwordHasher: { hash: async () => 'hashed', compare: async () => true },
      eventBus: bus,
    });
    await registerUser({ email: 'new@example.com', password: 'secret', name: 'Neha' });

    const createShop = createCreateShop({
      shopRepository: {
        create: async (s: any) => ({ id: 'shop-99', ...s }),
      } as unknown as ShopRepository,
      eventBus: bus,
    });
    await createShop({ name: 'Neha Store', owner_id: 'seller-1', category: 'Grocery' });

    const updateStatus = createUpdateOrderStatus({
      orderRepository: {
        updateSellerOrderStatusAtomically: async ({ sellerOrderId, newStatus }: any) => ({
          id: sellerOrderId,
          orderId: 'ord-cod-1',
          status: newStatus,
        }),
      } as unknown as OrderRepository,
      eventBus: bus,
    });
    await updateStatus({
      sellerOrderId: 'so-1',
      newStatus: 'shipped',
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });

    const cancelOrder = createCancelOrder({
      orderRepository: {
        cancelOrderAtomically: async ({ orderId }: any) => ({ orderId }),
      } as unknown as OrderRepository,
      eventBus: bus,
    });
    await cancelOrder({
      orderId: 'ord-cod-1',
      userId: 'cust-1',
      userRole: 'user',
      reason: 'Changed mind',
    });

    const badWebhook = createHandlePaymentWebhook({
      paymentRepository: {} as any,
      paymentGateway: { verifyWebhookSignature: () => false } as any,
      orderPaymentPort: {} as any,
      eventBus: bus,
    });
    await assert.rejects(() =>
      badWebhook({ rawBody: '{}', signatureHeader: 'bad' }),
    );

    await flushAsyncEvents();

    const templates = sentEmails.map((e) => e.templateName);
    assert.ok(templates.includes('auth/welcome'));
    assert.ok(templates.includes('admin/shop-registration'));
    assert.ok(templates.includes('orders/order-shipped'));
    assert.ok(templates.includes('orders/order-cancelled'));
    assert.ok(templates.includes('shops/order-cancelled'));
    assert.ok(templates.includes('admin/webhook-failure'));
  });
});
