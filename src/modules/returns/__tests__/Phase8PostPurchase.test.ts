import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCreateReturnRequest } from '../application/use-cases/CreateReturnRequest.js';
import { createReviewReturnRequest } from '../application/use-cases/ReviewReturnRequest.js';
import { createProcessReturnStep } from '../application/use-cases/ProcessReturnStep.js';
import { createProcessOrderRefund } from '../../payments/application/use-cases/ProcessOrderRefund.js';
import { createRefundLifecycleUseCases } from '../../payments/application/use-cases/RefundLifecycleUseCases.js';
import { createCancelOrder } from '../../orders/application/use-cases/CancelOrder.js';
import { createCancelSellerOrder } from '../../orders/application/use-cases/CancelSellerOrder.js';
import { createCreateDispute } from '../../disputes/application/use-cases/CreateDispute.js';
import { createGetDisputes } from '../../disputes/application/use-cases/GetDisputes.js';
import { createResolveDispute } from '../../disputes/application/use-cases/ResolveDispute.js';
import {
  isRestockableByPolicy,
  canTransitionReturnStatus,
} from '../domain/entities/ReturnRequest.js';
import {
  ForbiddenError,
  ValidationError,
} from '../../../shared/errors/DomainErrors.js';

const createFakeEventBus = () => {
  const events: Array<{ eventName: string; payload: any }> = [];
  return {
    events,
    bus: {
      publish: async (ev: any) => {
        events.push(ev);
      },
      publishAsync: (ev: any) => {
        events.push(ev);
      },
      subscribe: () => () => {},
    },
  };
};

describe('Phase 8: Post-Purchase Lifecycle (Returns, Refunds, Cancellations & Disputes)', () => {
  it('enforces return policy restock rules and status transition matrix', () => {
    assert.equal(isRestockableByPolicy('resellable', true), true);
    assert.equal(isRestockableByPolicy('unopened', true), true);
    assert.equal(isRestockableByPolicy('damaged', true), false);
    assert.equal(isRestockableByPolicy('defective', true), false);
    assert.equal(isRestockableByPolicy('resellable', false), false);

    assert.equal(canTransitionReturnStatus('requested', 'approved', 'shopkeeper'), true);
    assert.equal(canTransitionReturnStatus('rejected', 'overridden_approved', 'shopkeeper'), false);
    assert.equal(canTransitionReturnStatus('rejected', 'overridden_approved', 'admin'), true);
    assert.equal(canTransitionReturnStatus('completed', 'approved', 'admin'), false);
  });

  it('CreateReturnRequest uploads evidence images and emits RETURN_REQUESTED', async () => {
    const { bus, events } = createFakeEventBus();
    let uploadedCount = 0;

    const returnRepo: any = {
      createReturnRequestAtomically: async () => ({
        success: true,
        isIdempotentReplay: false,
        returnId: 'ret-1',
        returnNumber: 'RET-20261207-ABCD1234',
        orderId: 'ord-1',
        orderNumber: 'ORD-1001',
        sellerOrderId: 'so-1',
        shopName: 'Fresh Mart',
        customerId: 'cust-1',
        sellerId: 'seller-1',
        status: 'requested',
        requestedRefundAmount: 450,
      }),
      findById: async () => ({
        id: 'ret-1',
        returnNumber: 'RET-20261207-ABCD1234',
        orderId: 'ord-1',
        orderNumber: 'ORD-1001',
        sellerOrderId: 'so-1',
        shopId: 'shop-1',
        shopName: 'Fresh Mart',
        sellerId: 'seller-1',
        customerId: 'cust-1',
        resolutionType: 'refund',
        reasonCode: 'damaged_item',
        reasonDetails: 'Box crushed on arrival',
        status: 'requested',
        restockEligible: false,
        restockApplied: false,
        requestedRefundAmount: 450,
        currency: 'INR',
        items: [{ id: 'ri-1', orderItemId: 'oi-1', productId: 'p-1', productName: 'Olive Oil', quantity: 1, unitPrice: 450, refundableLineAmount: 450, restockedQuantity: 0 }],
        evidence: [{ id: 'ev-1', uploadedBy: 'cust-1', uploaderRole: 'customer', imageUrl: 'https://res.cloudinary.com/demo/ret.jpg', createdAt: new Date().toISOString() }],
        events: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    };

    const createReturn = createCreateReturnRequest({
      returnRepository: returnRepo,
      mediaStorage: {
        isConfigured: () => true,
        uploadImage: async () => {
          uploadedCount += 1;
          return {
            url: 'https://res.cloudinary.com/demo/ret.jpg',
            publicId: 'ret_1',
            provider: 'cloudinary',
            bytes: 1200,
            format: 'jpg',
          };
        },
        deleteImage: async () => true,
      },
      eventBus: bus,
      maxEvidenceImages: 5,
    });

    const res = await createReturn({
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      customerId: 'cust-1',
      userRole: 'user',
      resolutionType: 'refund',
      reasonCode: 'damaged_item',
      reasonDetails: 'Box crushed on arrival',
      items: [{ orderItemId: 'oi-1', quantity: 1 }],
      evidence: [{ imageDataUri: 'data:image/png;base64,iVBORw0KGgo=' }],
    });

    assert.equal(uploadedCount, 1);
    assert.equal(res.returnNumber, 'RET-20261207-ABCD1234');
    assert.equal(events.some((e) => e.eventName === 'return.requested'), true);
  });

  it('ReviewReturnRequest enforces rejectionReason and admin-only overrides', async () => {
    const { bus, events } = createFakeEventBus();
    const review = createReviewReturnRequest({
      returnRepository: {
        reviewReturnRequestAtomically: async () => ({}),
        findById: async () => ({
          id: 'ret-1',
          returnNumber: 'RET-1',
          orderId: 'ord-1',
          orderNumber: 'ORD-1',
          sellerOrderId: 'so-1',
          shopId: 'shop-1',
          sellerId: 'seller-1',
          customerId: 'cust-1',
          resolutionType: 'refund',
          reasonCode: 'defective_product',
          status: 'overridden_approved',
          adminOverrideReason: 'Verified damaged item from customer photos',
          restockEligible: false,
          restockApplied: false,
          requestedRefundAmount: 500,
          approvedRefundAmount: 500,
          currency: 'INR',
          items: [],
          evidence: [],
          events: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
      } as any,
      eventBus: bus,
    });

    await assert.rejects(
      () =>
        review({
          returnId: 'ret-1',
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          decision: 'rejected',
        }),
      ValidationError,
    );

    await assert.rejects(
      () =>
        review({
          returnId: 'ret-1',
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          decision: 'overridden_approved',
          overrideReason: 'Self override',
        }),
      ForbiddenError,
    );

    const overridden = await review({
      returnId: 'ret-1',
      actorId: 'admin-1',
      actorRole: 'admin',
      decision: 'overridden_approved',
      overrideReason: 'Verified damaged item from customer photos',
    });

    assert.equal(overridden.status, 'overridden_approved');
    assert.equal(events.some((e) => e.eventName === 'return.decision'), true);
  });

  it('ProcessReturnStep follows restock policy on inspect and supports replacement dispatch', async () => {
    const { bus, events } = createFakeEventBus();
    let capturedRestockFlag: boolean | null = null;
    let currentReturn: any = {
      id: 'ret-1',
      returnNumber: 'RET-1',
      orderId: 'ord-1',
      orderNumber: 'ORD-1',
      sellerOrderId: 'so-1',
      sellerOrderNumber: 'ORD-1-S01',
      shopId: 'shop-1',
      shopName: 'Shop A',
      sellerId: 'seller-1',
      customerId: 'cust-1',
      customerName: 'Riya',
      resolutionType: 'refund',
      reasonCode: 'damaged_item',
      status: 'received_by_seller',
      restockEligible: false,
      restockApplied: false,
      requestedRefundAmount: 300,
      approvedRefundAmount: 300,
      currency: 'INR',
      items: [{ id: 'ri-1', orderItemId: 'oi-1', productId: 'p-1', productName: 'Mug', quantity: 1, unitPrice: 300, refundableLineAmount: 300, restockedQuantity: 0 }],
      evidence: [],
      events: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const processStep = createProcessReturnStep({
      returnRepository: {
        findById: async () => currentReturn,
        processReturnStepAtomically: async () => ({
          success: true,
          status: 'inspected',
          restockEligible: false,
        }),
      } as any,
      processOrderRefund: async (refundInput) => {
        capturedRestockFlag = refundInput.restock;
        return {
          success: true,
          isIdempotentReplay: false,
          orderId: 'ord-1',
          paymentStatus: 'partially_refunded',
          orderStatus: 'delivered',
          refundedUnits: 1,
          restockedUnits: 0,
          transactionId: 'tx-1',
          items: [],
          refundId: 'rfd-1',
          refundNumber: 'RFD-1',
          refundStatus: 'succeeded',
        };
      },
      eventBus: bus,
    });

    const res = await processStep({
      returnId: 'ret-1',
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
      action: 'inspect',
      inspectionCondition: 'damaged',
      inspectionNotes: 'Cracked handle - do not restock',
    });

    assert.equal(capturedRestockFlag, false);
    assert.equal(res.refundResult?.refundNumber, 'RFD-1');

    // Replacement dispatch test
    currentReturn = { ...currentReturn, resolutionType: 'replacement', status: 'approved' };
    const replacementRes = await processStep({
      returnId: 'ret-1',
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
      action: 'dispatch_replacement',
      replacementNotes: 'Dispatched fresh mug via Delhivery',
    });
    assert.ok(replacementRes);
    assert.equal(events.some((e) => e.eventName === 'return.replacement_dispatched'), true);
  });

  it('ProcessOrderRefund uses 2-phase reservation, prevents duplicate gateway calls, and handles exceptions', async () => {
    const { bus, events } = createFakeEventBus();
    let gatewayCallCount = 0;
    let exceptionMarked = false;

    const refundRepo: any = {
      reserveRefundAtomically: async (params: any) => {
        if (params.idempotencyKey === 'replay-key') {
          return {
            success: true,
            isIdempotentReplay: true,
            refundId: 'rfd-1',
            refundNumber: 'RFD-1',
            status: 'succeeded',
            approvedAmount: 200,
            currency: 'INR',
            refundChannel: 'razorpay_original',
            isOnlinePaid: true,
            gatewayPaymentId: 'pay_1',
            gatewayRefundId: 'rfnd_1',
          };
        }
        return {
          success: true,
          isIdempotentReplay: false,
          refundId: 'rfd-2',
          refundNumber: 'RFD-2',
          status: 'processing',
          approvedAmount: 200,
          commissionReversedAmount: 20,
          sellerDebitAmount: 180,
          currency: 'INR',
          refundChannel: 'razorpay_original',
          isOnlinePaid: true,
          gatewayPaymentId: 'pay_1',
        };
      },
      finalizeRefundAtomically: async () => ({
        success: true,
        isIdempotentReplay: false,
        refundId: 'rfd-2',
        refundNumber: 'RFD-2',
        status: 'succeeded',
        transactionId: 'tx-2',
        paymentStatus: 'partially_refunded',
        orderStatus: 'delivered',
        refundedUnits: 1,
        restockedUnits: 1,
        commissionReversedAmount: 20,
        sellerDebitAmount: 180,
      }),
      markRefundExceptionAtomically: async () => {
        exceptionMarked = true;
        return { success: true, status: 'exception' };
      },
    };

    const orderRepo: any = {
      findById: async () => ({
        orderId: 'ord-1',
        orderNumber: 'ORD-1',
        grandTotal: 500,
        currency: 'INR',
        status: 'delivered',
        paymentStatus: 'paid',
        sellerOrders: [{ id: 'so-1', sellerId: 'seller-1' }],
      }),
    };

    const processRefund = createProcessOrderRefund({
      orderRepository: orderRepo,
      paymentRepository: {} as any,
      paymentGateway: {
        refundPayment: async () => {
          gatewayCallCount += 1;
          return {
            gatewayRefundId: 'rfnd_new',
            gatewayPaymentId: 'pay_1',
            amount: 200,
            currency: 'INR',
            status: 'processed',
          };
        },
      } as any,
      inventoryRepository: {} as any,
      refundRepository: refundRepo,
      eventBus: bus,
    });

    // Idempotent replay must NOT hit Razorpay
    const replay = await processRefund({
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      restock: true,
      refundAmount: 200,
      reason: 'Replay check',
      idempotencyKey: 'replay-key',
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
    });
    assert.equal(replay.isIdempotentReplay, true);
    assert.equal(gatewayCallCount, 0);

    // Fresh 2-phase refund hits gateway once and adjusts commission/seller balance
    const fresh = await processRefund({
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      restock: true,
      refundAmount: 200,
      reason: 'Partial return',
      idempotencyKey: 'fresh-key',
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
    });
    assert.equal(gatewayCallCount, 1);
    assert.equal(fresh.commissionReversedAmount, 20);
    assert.equal(fresh.sellerDebitAmount, 180);

    // Gateway failure escalates to exception queue
    const failingRefund = createProcessOrderRefund({
      orderRepository: orderRepo,
      paymentRepository: {} as any,
      paymentGateway: {
        refundPayment: async () => {
          throw new Error('Razorpay 502 Bad Gateway');
        },
      } as any,
      inventoryRepository: {} as any,
      refundRepository: refundRepo,
      eventBus: bus,
    });

    await assert.rejects(
      () =>
        failingRefund({
          orderId: 'ord-1',
          sellerOrderId: 'so-1',
          restock: false,
          refundAmount: 200,
          reason: 'Retry test',
          idempotencyKey: 'fail-key',
          actorId: 'admin-1',
          actorRole: 'admin',
        }),
      /Razorpay 502/,
    );
    assert.equal(exceptionMarked, true);
    assert.equal(events.some((e) => e.eventName === 'payment.refund_exception'), true);
  });

  it('CancelOrder & CancelSellerOrder auto-trigger refunds for paid pre-shipment orders', async () => {
    const { bus } = createFakeEventBus();
    const refundCalls: any[] = [];
    const cancelledShipments: string[] = [];

    const cancelOrder = createCancelOrder({
      orderRepository: {
        cancelOrderAtomically: async () => ({
          orderId: 'ord-paid-1',
          orderNumber: 'ORD-PAID-1',
          status: 'cancelled',
          paymentStatus: 'paid',
          currency: 'INR',
          subtotal: 1000,
          discountTotal: 0,
          shippingTotal: 50,
          taxTotal: 0,
          grandTotal: 1050,
          createdAt: new Date().toISOString(),
        }),
        findById: async () => ({
          orderId: 'ord-paid-1',
          orderNumber: 'ORD-PAID-1',
          status: 'cancelled',
          paymentStatus: 'refunded',
          currency: 'INR',
          subtotal: 1000,
          discountTotal: 0,
          shippingTotal: 50,
          taxTotal: 0,
          grandTotal: 1050,
          createdAt: new Date().toISOString(),
        }),
      } as any,
      processOrderRefund: async (input) => {
        refundCalls.push(input);
        return {
          success: true,
          isIdempotentReplay: false,
          orderId: input.orderId,
          paymentStatus: 'refunded',
          orderStatus: 'cancelled',
          refundedUnits: 1,
          restockedUnits: 0,
          transactionId: 'tx-1',
          items: [],
          refundId: 'rfd-auto-1',
          refundNumber: 'RFD-AUTO-1',
          refundStatus: 'succeeded',
          approvedAmount: 1050,
        };
      },
      shipmentRepository: {
        findByOrderId: async () => [{ id: 'shp-1', status: 'label_created' } as any],
        transitionStatusAtomically: async (params: any) => {
          cancelledShipments.push(params.shipmentId);
          return {} as any;
        },
      } as any,
      eventBus: bus,
    });

    const cancelRes = await cancelOrder({
      orderId: 'ord-paid-1',
      userId: 'cust-1',
      userRole: 'user',
      reason: 'Ordered by mistake',
    });

    assert.equal(cancelledShipments.includes('shp-1'), true);
    assert.equal(refundCalls.length, 1);
    assert.equal(refundCalls[0].restock, false);
    assert.equal(cancelRes.autoRefund?.refundNumber, 'RFD-AUTO-1');

    const cancelPackage = createCancelSellerOrder({
      orderRepository: {
        cancelSellerOrderAtomically: async () => ({
          success: true,
          orderId: 'ord-mv-1',
          sellerOrderId: 'so-2',
          sellerOrderStatus: 'cancelled',
          parentOrderStatus: 'partially_cancelled',
          paymentStatus: 'paid',
          cancelledAmount: 400,
          isFullOrderCancelled: false,
        }),
        findById: async () => ({
          orderId: 'ord-mv-1',
          orderNumber: 'ORD-MV-1',
          status: 'partially_cancelled',
          paymentStatus: 'partially_refunded',
          currency: 'INR',
          subtotal: 900,
          discountTotal: 0,
          shippingTotal: 50,
          taxTotal: 0,
          grandTotal: 950,
          sellerOrders: [{ id: 'so-2', items: [{ id: 'oi-2', quantity: 1 }] }],
          createdAt: new Date().toISOString(),
        }),
      } as any,
      processOrderRefund: async (input) => {
        refundCalls.push(input);
        return {
          success: true,
          isIdempotentReplay: false,
          orderId: input.orderId,
          paymentStatus: 'partially_refunded',
          orderStatus: 'partially_cancelled',
          refundedUnits: 1,
          restockedUnits: 0,
          transactionId: 'tx-2',
          items: [],
          refundId: 'rfd-pkg-2',
          refundNumber: 'RFD-PKG-2',
          refundStatus: 'succeeded',
          approvedAmount: 400,
        };
      },
      eventBus: bus,
    });

    const pkgRes = await cancelPackage({
      orderId: 'ord-mv-1',
      sellerOrderId: 'so-2',
      userId: 'cust-1',
      userRole: 'user',
      reason: 'Cancel one store package',
    });
    assert.equal(pkgRes.parentOrderStatus, 'partially_cancelled');
    assert.equal(pkgRes.autoRefund?.refundNumber, 'RFD-PKG-2');
  });

  it('Disputes: creates dispute, filters internal notes, and resolves with return override & refund', async () => {
    const { bus, events } = createFakeEventBus();
    const baseDispute: any = {
      id: 'dsp-1',
      disputeNumber: 'DSP-1',
      orderId: 'ord-1',
      orderNumber: 'ORD-1',
      sellerOrderId: 'so-1',
      returnRequestId: 'ret-1',
      customerId: 'cust-1',
      sellerId: 'seller-1',
      category: 'return_rejected',
      title: 'Seller wrongly rejected damaged return',
      description: 'Photos clearly show broken seal and leak.',
      claimedAmount: 500,
      currency: 'INR',
      status: 'open',
      priority: 'high',
      overrideReturnDecision: false,
      messages: [
        { id: 'm1', senderId: 'cust-1', senderRole: 'customer', message: 'See photos', isInternalAdminNote: false, createdAt: new Date().toISOString() },
      ],
      evidence: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const disputeRepo: any = {
      createDisputeAtomically: async () => ({
        success: true,
        isIdempotentReplay: false,
        disputeId: 'dsp-1',
        disputeNumber: 'DSP-1',
        orderId: 'ord-1',
        orderNumber: 'ORD-1',
        customerId: 'cust-1',
        sellerId: 'seller-1',
        status: 'open',
        claimedAmount: 500,
        currency: 'INR',
      }),
      findById: async (_id: string, includeInternalNotes?: boolean) => ({
        ...baseDispute,
        messages: includeInternalNotes
          ? [
              ...baseDispute.messages,
              { id: 'm2', senderId: 'admin-1', senderRole: 'admin', message: 'Internal fraud check clear', isInternalAdminNote: true, createdAt: new Date().toISOString() },
            ]
          : baseDispute.messages,
      }),
      resolveDisputeAtomically: async () => {
        baseDispute.status = 'resolved_customer_favor';
        baseDispute.overrideReturnDecision = true;
        baseDispute.resolvedAmount = 500;
        baseDispute.resolutionNotes = 'Overridden in customer favor';
        return { success: true };
      },
    };

    const createDispute = createCreateDispute({
      disputeRepository: disputeRepo,
      mediaStorage: {
        isConfigured: () => true,
        uploadImage: async () => ({
          url: 'https://cdn/dsp.jpg',
          publicId: 'dsp1',
          provider: 'cloudinary',
          bytes: 1000,
          format: 'jpg',
        }),
        deleteImage: async () => true,
      },
      eventBus: bus,
    });
    const created = await createDispute({
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      returnRequestId: 'ret-1',
      customerId: 'cust-1',
      userRole: 'user',
      category: 'return_rejected',
      title: 'Seller wrongly rejected damaged return',
      description: 'Photos clearly show broken seal and leak.',
      claimedAmount: 500,
    });
    assert.equal(created.disputeNumber, 'DSP-1');
    assert.equal(events.some((e) => e.eventName === 'order.disputed'), true);

    const getDisputes = createGetDisputes(disputeRepo);
    const custView = await getDisputes.getDisputeById('dsp-1', 'cust-1', 'user');
    const adminView = await getDisputes.getDisputeById('dsp-1', 'admin-1', 'admin');
    assert.equal(custView.messages.some((m) => m.isInternalAdminNote), false);
    assert.equal(adminView.messages.some((m) => m.isInternalAdminNote), true);

    const resolveDispute = createResolveDispute({
      disputeRepository: disputeRepo,
      processOrderRefund: async () => ({
        success: true,
        isIdempotentReplay: false,
        orderId: 'ord-1',
        paymentStatus: 'refunded',
        orderStatus: 'returned',
        refundedUnits: 1,
        restockedUnits: 0,
        transactionId: 'tx-dsp',
        items: [],
        refundId: 'rfd-dsp-1',
        refundNumber: 'RFD-DSP-1',
        approvedAmount: 500,
      }),
      eventBus: bus,
    });

    const resolved = await resolveDispute({
      disputeId: 'dsp-1',
      adminId: 'admin-1',
      adminRole: 'admin',
      outcome: 'resolved_customer_favor',
      resolutionNotes: 'Overridden in customer favor',
      resolvedAmount: 500,
      overrideReturnDecision: true,
      issueRefund: true,
    });

    assert.equal(resolved.status, 'resolved_customer_favor');
    assert.equal(resolved.overrideReturnDecision, true);
    assert.equal(events.some((e) => e.eventName === 'dispute.resolved'), true);
  });

  it('syncs pending gateway refunds and completes inspected return requests with order returned status', async () => {
    const { bus, events } = createFakeEventBus();
    let finalizedPayload: any = null;
    let returnStatus = 'inspected';
    let refundStatus: 'pending' | 'succeeded' = 'pending';

    const refundRecord = {
      id: 'rfd-pending-1',
      refundNumber: 'RFD-20261208-PENDING1',
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      paymentId: 'pay-rec-1',
      returnRequestId: 'ret-inspected-1',
      customerId: 'cust-1',
      sellerId: 'seller-1',
      refundType: 'return_partial' as const,
      refundChannel: 'razorpay_original' as const,
      get status() {
        return refundStatus;
      },
      requestedAmount: 800,
      approvedAmount: 800,
      shippingRefundAmount: 0,
      commissionReversedAmount: 80,
      sellerDebitAmount: 720,
      currency: 'INR',
      gateway: 'razorpay',
      gatewayRefundId: 'rfnd_pending_123',
      restockApplied: true,
      retryCount: 0,
      payoutDestination: {},
      reason: 'Return inspected (resellable)',
      idempotencyKey: 'return-refund:ret-inspected-1',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const refundRepo: any = {
      findRefundById: async () => refundRecord,
      findRefundByReturnRequestId: async () => refundRecord,
      finalizeRefundAtomically: async (params: any) => {
        finalizedPayload = params;
        refundStatus = 'succeeded';
        returnStatus = 'completed';
        return {
          success: true,
          isIdempotentReplay: false,
          refundId: params.refundId,
          refundNumber: 'RFD-20261208-PENDING1',
          status: 'succeeded',
          transactionId: 'tx-sync-1',
          paymentStatus: 'partially_refunded',
          orderStatus: 'returned',
          refundedUnits: 1,
          restockedUnits: 1,
        };
      },
    };

    const processReturnStep = createProcessReturnStep({
      returnRepository: {
        findById: async () => ({
          id: 'ret-inspected-1',
          returnNumber: 'RET-20261208-FB0F1B50',
          orderId: 'ord-1',
          sellerOrderId: 'so-1',
          shopId: 'shop-1',
          sellerId: 'seller-1',
          customerId: 'cust-1',
          resolutionType: 'refund',
          reasonCode: 'damaged_item',
          status: returnStatus,
          restockEligible: true,
          restockApplied: false,
          requestedRefundAmount: 800,
          currency: 'INR',
          items: [{ id: 'ri-1', orderItemId: 'oi-1', productId: 'prod-1', productName: 'Noise Watch', quantity: 1, unitPrice: 800, refundableLineAmount: 800, restockedQuantity: 0 }],
          evidence: [],
          events: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
      } as any,
      refundRepository: refundRepo,
      paymentGateway: {
        fetchRefund: async () => ({
          gatewayRefundId: 'rfnd_pending_123',
          gatewayPaymentId: 'pay_123',
          amount: 800,
          currency: 'INR',
          status: 'processed',
          rawResponse: { id: 'rfnd_pending_123', status: 'processed' },
        }),
      } as any,
      eventBus: bus,
    });

    const completed = await processReturnStep({
      returnId: 'ret-inspected-1',
      actorId: 'seller-1',
      actorRole: 'shopkeeper',
      action: 'complete_refund',
    });

    assert.equal(completed.status, 'completed');
    assert.equal(finalizedPayload.refundStatus, 'succeeded');
    assert.equal(completed.refundResult?.orderStatus, 'returned');
    assert.equal(events.some((e) => e.eventName === 'payment.refund_completed'), true);

    // Also verify RefundLifecycleUseCases.syncGatewayRefundStatus works for pending direct refunds
    refundStatus = 'pending';
    const lifecycle = createRefundLifecycleUseCases({
      orderRepository: {} as any,
      paymentRepository: {} as any,
      paymentGateway: {
        fetchRefund: async () => ({
          gatewayRefundId: 'rfnd_pending_123',
          gatewayPaymentId: 'pay_123',
          amount: 800,
          currency: 'INR',
          status: 'processed',
        }),
      } as any,
      refundRepository: refundRepo,
      processOrderRefund: (async () => ({})) as any,
      eventBus: bus,
    });

    const synced = await lifecycle.syncGatewayRefundStatus({
      refundId: 'rfd-pending-1',
      actorId: 'admin-1',
      actorRole: 'admin',
    });
    assert.equal(synced?.status, 'succeeded');
  });
});
