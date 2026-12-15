import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGetOrderInvoice } from '../GetOrderInvoice.js';
import type { OrderRepository } from '../../ports/OrderRepository.js';
import type { OrderDTO } from '../../dto/OrderDTO.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../../shared/errors/DomainErrors.js';

describe('GetOrderInvoice Use Case & InvoiceService', () => {
  const paidOrder: OrderDTO = {
    orderId: 'order-inv-1',
    orderNumber: 'ORD-20261128-INV01',
    status: 'delivered',
    paymentStatus: 'paid',
    paymentMethod: 'upi',
    paymentDetails: {
      gateway: 'razorpay',
      gatewayOrderId: 'order_rzp_1',
      gatewayPaymentId: 'pay_rzp_987',
      paidAt: '2026-11-28T10:05:00Z',
    },
    currency: 'INR',
    subtotal: 450,
    discountTotal: 50,
    shippingTotal: 50,
    taxTotal: 0,
    grandTotal: 450,
    customerName: 'Rahul Tester',
    customerPhone: '9876543210',
    shippingAddressSnapshot: {
      id: 'addr-1',
      recipientName: 'Rahul Tester',
      phone: '9876543210',
      houseBuilding: 'Flat 202',
      street: 'NH5',
      landmark: null,
      locality: 'Sector 126',
      village: null,
      city: 'Kharar',
      district: 'SAS Nagar',
      state: 'Punjab',
      postalCode: '140301',
      country: 'India',
    },
    createdAt: '2026-11-28T10:00:00Z',
    sellerOrders: [
      {
        id: 'so-1',
        sellerOrderNumber: 'ORD-20261128-INV01-S01',
        shopId: 'shop-1',
        sellerId: 'seller-secret-1',
        shopNameSnapshot: 'Rana Store',
        shopDetails: {
          id: 'shop-1',
          name: 'Rana Store',
          location: 'Kharar, Punjab',
          category: 'Groceries',
        },
        status: 'delivered',
        currency: 'INR',
        subtotal: 450,
        discountTotal: 50,
        shippingTotal: 50,
        taxTotal: 0,
        totalAmount: 450,
        createdAt: '2026-11-28T10:00:00Z',
        items: [
          {
            id: 'oi-1',
            productId: 'prod-1',
            productName: 'Tea Pati Premium',
            productSku: 'TEA-001',
            selectedVariant: { Size: 'L', Color: 'Black' },
            unitPrice: 150,
            quantity: 3,
            discountAmount: 0,
            taxAmount: 0,
            lineTotal: 450,
            currency: 'INR',
          },
        ],
      },
    ],
  };
  (paidOrder as any).userId = 'cust-123';

  const createMockRepo = (order: OrderDTO | null = paidOrder): OrderRepository => ({
    createOrderAtomically: async () => paidOrder,
    findById: async () => order,
    findByUserId: async () => [],
    findOrdersByCustomer: async () => ({ orders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findSellerOrders: async () => ({ sellerOrders: [], total: 0, page: 1, limit: 10, totalPages: 1 }),
    findStatusHistoryByOrderId: async () => [],
    cancelOrderAtomically: async () => paidOrder,
    updateSellerOrderStatusAtomically: async () => ({} as any),
  });

  it('rejects missing order and unauthorized user access', async () => {
    const getInvoice = createGetOrderInvoice({ orderRepository: createMockRepo(null) });
    await assert.rejects(
      () =>
        getInvoice({
          orderId: paidOrder.orderId,
          requestingUser: { id: 'cust-123', role: 'user' },
        }),
      NotFoundError,
    );

    const forbiddenInvoice = createGetOrderInvoice({ orderRepository: createMockRepo(paidOrder) });
    await assert.rejects(
      () =>
        forbiddenInvoice({
          orderId: paidOrder.orderId,
          requestingUser: { id: 'other-user', role: 'user' },
        }),
      ForbiddenError,
    );
  });

  it('blocks invoice generation for payment_failed orders', async () => {
    const failedOrder: OrderDTO = {
      ...paidOrder,
      status: 'payment_failed',
      paymentStatus: 'failed',
    };
    (failedOrder as any).userId = 'cust-123';

    const getInvoice = createGetOrderInvoice({ orderRepository: createMockRepo(failedOrder) });
    await assert.rejects(
      () =>
        getInvoice({
          orderId: failedOrder.orderId,
          requestingUser: { id: 'cust-123', role: 'user' },
        }),
      ValidationError,
    );
  });

  it('generates structured invoice JSON, printable HTML, and valid %PDF-1.4 binary', async () => {
    const getInvoice = createGetOrderInvoice({ orderRepository: createMockRepo(paidOrder) });

    const jsonRes = await getInvoice({
      orderId: paidOrder.orderId,
      format: 'json',
      requestingUser: { id: 'cust-123', role: 'user' },
    });
    assert.equal(jsonRes.invoice.invoiceNumber, 'INV-ORD-20261128-INV01');
    assert.equal(jsonRes.invoice.paymentReference, 'pay_rzp_987');
    assert.equal(jsonRes.invoice.packages[0].shopLocation, 'Kharar, Punjab');
    assert.equal(jsonRes.invoice.packages[0].items[0].productSku, 'TEA-001');

    const htmlRes = await getInvoice({
      orderId: paidOrder.orderId,
      format: 'html',
      requestingUser: { id: 'cust-123', role: 'user' },
    });
    assert.ok(htmlRes.htmlContent?.includes('INV-ORD-20261128-INV01'));
    assert.ok(htmlRes.htmlContent?.includes('Tea Pati Premium'));

    const pdfRes = await getInvoice({
      orderId: paidOrder.orderId,
      format: 'pdf',
      requestingUser: { id: 'cust-123', role: 'user' },
    });
    assert.ok(Buffer.isBuffer(pdfRes.pdfBuffer));
    const pdfHead = pdfRes.pdfBuffer!.subarray(0, 8).toString('utf8');
    assert.ok(pdfHead.startsWith('%PDF-1.4'));
    assert.ok(pdfRes.pdfBuffer!.toString('utf8').includes('%%EOF'));
  });
});
