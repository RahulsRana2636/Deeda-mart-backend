import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { ShipmentRepository, SellerOrderShipmentContext } from '../application/ports/ShipmentRepository.js';
import type { ShipmentDTO } from '../application/dto/ShipmentDTO.js';
import type { MediaStoragePort } from '../../../infrastructure/media/MediaStoragePort.js';
import { createMockShippingProvider } from '../infrastructure/providers/MockShippingProvider.js';
import { createShippingProviderRegistry } from '../infrastructure/providers/ShippingProviderRegistry.js';
import { createCreateShipment } from '../application/use-cases/CreateShipment.js';
import { createSchedulePickup } from '../application/use-cases/SchedulePickup.js';
import { createRecordFailedDelivery } from '../application/use-cases/RecordFailedDelivery.js';
import { createConfirmDelivery } from '../application/use-cases/ConfirmDelivery.js';
import { createTrackShipment } from '../application/use-cases/TrackShipment.js';
import { createCancelShipment } from '../application/use-cases/CancelShipment.js';
import { createHandleCourierWebhook } from '../application/use-cases/HandleCourierWebhook.js';
import { ForbiddenError, ValidationError } from '../../../shared/errors/DomainErrors.js';

function buildInMemoryHarness() {
  const shipments = new Map<string, ShipmentDTO>();
  const webhooks = new Map<string, { id: string; processingStatus: string }>();

  const sellerOrderContext: SellerOrderShipmentContext = {
    sellerOrderId: 'so-1',
    sellerOrderNumber: 'ORD-100-S01',
    orderId: 'ord-1',
    orderNumber: 'ORD-100',
    shopId: 'shop-1',
    sellerId: 'seller-1',
    shopName: 'Deeda Store',
    shopLocation: 'Mumbai',
    status: 'ready_for_pickup',
    paymentMethod: 'cod',
    paymentStatus: 'unpaid',
    totalAmount: 1000,
    customerName: 'Riya Patel',
    customerPhone: '9876543210',
    shippingAddressSnapshot: {
      id: 'addr-1',
      recipientName: 'Riya Patel',
      phone: '9876543210',
      houseBuilding: '12B Park View',
      street: 'Link Road',
      landmark: null,
      locality: 'Bandra',
      village: null,
      city: 'Mumbai',
      district: null,
      state: 'Maharashtra',
      postalCode: '400050',
      country: 'India',
    },
    items: [
      {
        orderItemId: 'oi-1',
        productId: 'p-1',
        productName: 'Cotton Kurta',
        quantity: 3,
        shippedQuantity: 0,
        remainingQuantity: 3,
      },
    ],
  };

  const repo: ShipmentRepository = {
    getSellerOrderContext: async (id) => (id === 'so-1' ? sellerOrderContext : null),
    createShipmentAtomically: async (params) => {
      const id = `shp-${shipments.size + 1}`;
      const itemsToUse = params.items && params.items.length > 0
        ? params.items.map((it, idx) => {
            const oi = sellerOrderContext.items.find((x) => x.orderItemId === it.orderItemId)!;
            oi.shippedQuantity += it.quantity;
            oi.remainingQuantity -= it.quantity;
            return {
              id: `si-${idx + 1}`,
              orderItemId: it.orderItemId,
              productId: oi.productId,
              productName: oi.productName,
              quantity: it.quantity,
            };
          })
        : sellerOrderContext.items.map((oi, idx) => {
            const q = oi.remainingQuantity;
            oi.shippedQuantity += q;
            oi.remainingQuantity = 0;
            return {
              id: `si-${idx + 1}`,
              orderItemId: oi.orderItemId,
              productId: oi.productId,
              productName: oi.productName,
              quantity: q,
            };
          });

      const dto: ShipmentDTO = {
        id,
        shipmentNumber: `SHP-TEST-${shipments.size + 1}`,
        orderId: sellerOrderContext.orderId,
        orderNumber: sellerOrderContext.orderNumber,
        sellerOrderId: sellerOrderContext.sellerOrderId,
        sellerOrderNumber: sellerOrderContext.sellerOrderNumber,
        shopId: sellerOrderContext.shopId,
        sellerId: sellerOrderContext.sellerId,
        shopName: sellerOrderContext.shopName,
        shopLocation: sellerOrderContext.shopLocation,
        provider: params.provider,
        courierCode: params.courierCode,
        courierName: params.courierName,
        serviceType: params.serviceType,
        trackingNumber: params.trackingNumber,
        trackingUrl: params.trackingUrl,
        labelUrl: `/api/shipments/${id}/label`,
        status: 'label_created',
        shippingCost: params.shippingCost,
        weightGrams: params.weightGrams,
        dimensionsCm: params.dimensionsCm,
        isCod: true,
        codAmount: sellerOrderContext.totalAmount,
        estimatedDeliveryAt: params.estimatedDeliveryAt,
        deliveryAttempts: 0,
        maxDeliveryAttempts: params.maxDeliveryAttempts,
        currentLocation: sellerOrderContext.shopName,
        customerName: sellerOrderContext.customerName,
        shippingAddressSnapshot: sellerOrderContext.shippingAddressSnapshot,
        items: itemsToUse,
        events: [
          {
            id: `ev-${Date.now()}`,
            shipmentId: id,
            previousStatus: null,
            newStatus: 'label_created',
            eventCode: 'LABEL_GENERATED',
            location: sellerOrderContext.shopName,
            description: 'Label created',
            actorId: params.userId,
            actorType: 'seller',
            occurredAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      shipments.set(id, dto);
      return dto;
    },
    transitionStatusAtomically: async (params) => {
      const existing = shipments.get(params.shipmentId)!;
      let newStatus = params.newStatus as ShipmentDTO['status'];
      let attempts = existing.deliveryAttempts;
      if (params.newStatus === 'delivery_failed') {
        attempts += 1;
        if (attempts >= existing.maxDeliveryAttempts) {
          newStatus = 'rto_initiated';
        }
      }
      const updated: ShipmentDTO = {
        ...existing,
        status: newStatus,
        currentLocation: params.location ?? existing.currentLocation,
        pickupScheduledAt: params.pickupScheduledAt ?? existing.pickupScheduledAt,
        pickupSlot: params.pickupSlot ?? existing.pickupSlot,
        pickupToken: params.pickupToken ?? existing.pickupToken,
        deliveryAttempts: attempts,
        lastFailureReason: params.failureReason ?? existing.lastFailureReason,
        nextRetryAt: params.nextRetryAt ?? existing.nextRetryAt,
        podImageUrl: params.podImageUrl ?? existing.podImageUrl,
        podPublicId: params.podPublicId ?? existing.podPublicId,
        podReceiverName: params.podReceiverName ?? existing.podReceiverName,
        podNotes: params.podNotes ?? existing.podNotes,
        deliveredAt: newStatus === 'delivered' ? new Date().toISOString() : existing.deliveredAt,
        events: [
          {
            id: `ev-${existing.events.length + 1}`,
            shipmentId: existing.id,
            previousStatus: existing.status,
            newStatus,
            eventCode: params.eventCode,
            location: params.location ?? null,
            description: params.description,
            actorId: params.actorId,
            actorType: params.actorType,
            occurredAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
          ...existing.events,
        ],
      };
      shipments.set(existing.id, updated);
      return updated;
    },
    reassignCourier: async () => {
      throw new Error('Not needed in this test');
    },
    findById: async (id) => shipments.get(id) || null,
    findByTrackingNumber: async (awb) =>
      Array.from(shipments.values()).find((s) => s.trackingNumber === awb) || null,
    findByOrderId: async (orderId) =>
      Array.from(shipments.values()).filter((s) => s.orderId === orderId),
    findBySellerOrderId: async (soId) =>
      Array.from(shipments.values()).filter((s) => s.sellerOrderId === soId),
    findPaginatedShipments: async () => ({
      shipments: Array.from(shipments.values()),
      total: shipments.size,
      page: 1,
      limit: 10,
      totalPages: 1,
    }),
    findOrderOwnerId: async (orderId) => (orderId === 'ord-1' ? 'customer-1' : null),
    findWebhookEvent: async (provider, eventId) => webhooks.get(`${provider}:${eventId}`) || null,
    saveWebhookEvent: async (params) => {
      webhooks.set(`${params.provider}:${params.providerEventId}`, {
        id: 'wh-1',
        processingStatus: params.processingStatus,
      });
    },
  };

  const mockMediaStorage: MediaStoragePort = {
    isConfigured: () => true,
    uploadImage: async (input) => ({
      url: `https://res.cloudinary.com/demo/image/upload/${input.folder}/${input.publicId}.png`,
      publicId: `${input.folder}/${input.publicId}`,
      provider: 'cloudinary',
      bytes: 120,
      format: 'png',
    }),
    deleteImage: async () => true,
  };

  const provider = createMockShippingProvider({
    frontendUrl: 'http://localhost:3000',
    webhookSecret: 'hook_secret',
  });
  const providerRegistry = createShippingProviderRegistry([provider], 'mock');

  return { repo, mockMediaStorage, providerRegistry, shipments };
}

describe('Phase 7: Shipment Use Cases & Multi-Shipment Lifecycle', () => {
  it('supports splitting a single seller order into multiple shipments and blocks over-allocation', async () => {
    const { repo, providerRegistry } = buildInMemoryHarness();
    const createShipment = createCreateShipment({
      shipmentRepository: repo,
      providerRegistry,
    });

    const first = await createShipment({
      sellerOrderId: 'so-1',
      courierCode: 'delhivery',
      serviceType: 'surface',
      items: [{ orderItemId: 'oi-1', quantity: 2 }],
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });

    assert.equal(first.items[0].quantity, 2);

    await assert.rejects(
      () =>
        createShipment({
          sellerOrderId: 'so-1',
          courierCode: 'bluedart',
          serviceType: 'express',
          items: [{ orderItemId: 'oi-1', quantity: 2 }],
          userId: 'seller-1',
          userRole: 'shopkeeper',
        }),
      (err) => err instanceof ValidationError && /Only 1 unshipped unit/.test(err.message),
    );

    const second = await createShipment({
      sellerOrderId: 'so-1',
      courierCode: 'bluedart',
      serviceType: 'express',
      items: [{ orderItemId: 'oi-1', quantity: 1 }],
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });

    assert.equal(second.items[0].quantity, 1);
    assert.notEqual(first.trackingNumber, second.trackingNumber);
  });

  it('derives shipment weight and dimensions from product specifications when omitted', async () => {
    const { repo, providerRegistry } = buildInMemoryHarness();
    const origCtx = await repo.getSellerOrderContext('so-1');
    origCtx!.items[0].productName = 'Smart TV 43 inch';
    origCtx!.items[0].weightKg = 11.5;
    origCtx!.items[0].lengthCm = 110;
    origCtx!.items[0].widthCm = 68;
    origCtx!.items[0].heightCm = 14;

    const createShipment = createCreateShipment({
      shipmentRepository: repo,
      providerRegistry,
    });

    const created = await createShipment({
      sellerOrderId: 'so-1',
      courierCode: 'xpressbees',
      serviceType: 'surface',
      items: [{ orderItemId: 'oi-1', quantity: 1 }],
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });

    assert.equal(created.weightGrams, 11500);
    assert.deepEqual(created.dimensionsCm, { length: 110, width: 68, height: 14 });
  });

  it('rejects shipment creation by non-owner seller', async () => {
    const { repo, providerRegistry } = buildInMemoryHarness();
    const createShipment = createCreateShipment({
      shipmentRepository: repo,
      providerRegistry,
    });

    await assert.rejects(
      () =>
        createShipment({
          sellerOrderId: 'so-1',
          userId: 'other-seller',
          userRole: 'shopkeeper',
        }),
      (err) => err instanceof ForbiddenError,
    );
  });

  it('handles pickup, failed delivery attempts up to max RTO, and delivery confirmation with Cloudinary POD', async () => {
    const { repo, mockMediaStorage, providerRegistry } = buildInMemoryHarness();
    const createShipment = createCreateShipment({
      shipmentRepository: repo,
      providerRegistry,
      maxDeliveryAttempts: 2,
    });
    const schedulePickup = createSchedulePickup({ shipmentRepository: repo, providerRegistry });
    const recordFailedDelivery = createRecordFailedDelivery({ shipmentRepository: repo });
    const confirmDelivery = createConfirmDelivery({
      shipmentRepository: repo,
      mediaStorage: mockMediaStorage,
    });
    const trackShipment = createTrackShipment({ shipmentRepository: repo });

    // Shipment 1: pickup -> out_for_delivery -> fail once -> deliver with POD
    const s1 = await createShipment({
      sellerOrderId: 'so-1',
      items: [{ orderItemId: 'oi-1', quantity: 1 }],
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });

    const pickedUpScheduled = await schedulePickup({
      shipmentId: s1.id,
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });
    assert.equal(pickedUpScheduled.status, 'pickup_scheduled');
    assert.ok(pickedUpScheduled.pickupToken?.startsWith('PKP-'));

    // Simulate scan to out_for_delivery directly via repo for test setup
    await repo.transitionStatusAtomically({
      shipmentId: s1.id,
      newStatus: 'out_for_delivery',
      actorId: 'seller-1',
      actorType: 'courier',
      eventCode: 'OUT_FOR_DELIVERY',
      description: 'Out for delivery',
    });

    const failed1 = await recordFailedDelivery({
      shipmentId: s1.id,
      reasonCode: 'CUSTOMER_UNAVAILABLE',
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });
    assert.equal(failed1.status, 'delivery_failed');
    assert.equal(failed1.deliveryAttempts, 1);

    const delivered = await confirmDelivery({
      shipmentId: s1.id,
      receiverName: 'Riya Patel',
      podImageDataUri:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });
    assert.equal(delivered.status, 'delivered');
    assert.ok(delivered.podImageUrl?.includes('res.cloudinary.com'));
    assert.equal(delivered.podReceiverName, 'Riya Patel');

    // Public tracking masks POD & recipientName when unauthenticated, reveals when owner
    const anonView = await trackShipment({ trackingNumber: delivered.trackingNumber });
    assert.equal(anonView.isAuthenticatedDetail, false);
    assert.equal(anonView.podImageUrl, undefined);

    const ownerView = await trackShipment({
      trackingNumber: delivered.trackingNumber,
      requestingUser: { id: 'customer-1', role: 'user' },
    });
    assert.equal(ownerView.isAuthenticatedDetail, true);
    assert.equal(ownerView.podImageUrl, delivered.podImageUrl);

    // Shipment 2: 2 failed attempts auto-initiates RTO
    const s2 = await createShipment({
      sellerOrderId: 'so-1',
      items: [{ orderItemId: 'oi-1', quantity: 2 }],
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });
    await repo.transitionStatusAtomically({
      shipmentId: s2.id,
      newStatus: 'out_for_delivery',
      actorId: 'seller-1',
      actorType: 'courier',
      eventCode: 'OUT_FOR_DELIVERY',
      description: 'Out for delivery',
    });
    await recordFailedDelivery({
      shipmentId: s2.id,
      reasonCode: 'COD_NOT_READY',
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });
    await repo.transitionStatusAtomically({
      shipmentId: s2.id,
      newStatus: 'out_for_delivery',
      actorId: 'seller-1',
      actorType: 'courier',
      eventCode: 'OUT_FOR_DELIVERY',
      description: 'Re-attempting delivery',
    });
    const rto = await recordFailedDelivery({
      shipmentId: s2.id,
      reasonCode: 'CUSTOMER_REFUSED',
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });
    assert.equal(rto.status, 'rto_initiated');
    assert.equal(rto.deliveryAttempts, 2);
  });

  it('processes signed courier webhook idempotently and enforces pre-pickup cancellation', async () => {
    const { repo, providerRegistry } = buildInMemoryHarness();
    const createShipment = createCreateShipment({
      shipmentRepository: repo,
      providerRegistry,
    });
    const handleWebhook = createHandleCourierWebhook({
      shipmentRepository: repo,
      providerRegistry,
    });
    const cancelShipment = createCancelShipment({
      shipmentRepository: repo,
      providerRegistry,
    });

    const shp = await createShipment({
      sellerOrderId: 'so-1',
      userId: 'seller-1',
      userRole: 'shopkeeper',
    });

    const body = {
      eventId: 'evt-unique-1',
      trackingNumber: shp.trackingNumber,
      status: 'picked_up',
      location: 'Mumbai Hub',
    };
    const rawBody = JSON.stringify(body);
    const sig = crypto.createHmac('sha256', 'hook_secret').update(rawBody).digest('hex');

    const firstCall = await handleWebhook({
      provider: 'mock',
      headers: { 'x-mock-shipping-signature': sig },
      rawBody,
      parsedBody: body,
    });
    assert.equal(firstCall.isIdempotentReplay, false);
    assert.equal(firstCall.shipment?.status, 'picked_up');

    const replayCall = await handleWebhook({
      provider: 'mock',
      headers: { 'x-mock-shipping-signature': sig },
      rawBody,
      parsedBody: body,
    });
    assert.equal(replayCall.isIdempotentReplay, true);

    await assert.rejects(
      () =>
        cancelShipment({
          shipmentId: shp.id,
          userId: 'seller-1',
          userRole: 'shopkeeper',
        }),
      (err) => err instanceof ValidationError && /cannot be cancelled once picked up/i.test(err.message),
    );
  });
});
