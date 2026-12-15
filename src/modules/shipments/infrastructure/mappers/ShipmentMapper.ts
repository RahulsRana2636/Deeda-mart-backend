import type {
  PublicTrackingDTO,
  ShipmentDTO,
  ShipmentEventDTO,
  ShipmentItemDTO,
} from '../../application/dto/ShipmentDTO.js';

export const ShipmentMapper = {
  toEventDTO(row: any): ShipmentEventDTO {
    return {
      id: row.id,
      shipmentId: row.shipmentId || row.shipment_id,
      previousStatus: row.previousStatus ?? row.previous_status ?? null,
      newStatus: row.newStatus || row.new_status,
      eventCode: row.eventCode || row.event_code,
      location: row.location ?? null,
      description: row.description,
      actorId: row.actorId ?? row.actor_id ?? null,
      actorType: row.actorType || row.actor_type || 'system',
      occurredAt: row.occurredAt || row.occurred_at,
      createdAt: row.createdAt || row.created_at,
    };
  },

  toItemDTO(row: any): ShipmentItemDTO {
    return {
      id: row.id,
      orderItemId: row.orderItemId || row.order_item_id,
      productId: row.productId ?? row.product_id ?? null,
      productName: row.productName || row.product_name,
      quantity: Number(row.quantity || 0),
    };
  },

  toDTO(row: any): ShipmentDTO {
    const rawItems = Array.isArray(row.items || row.shipment_items)
      ? row.items || row.shipment_items
      : [];
    const rawEvents = Array.isArray(row.events || row.shipment_events)
      ? row.events || row.shipment_events
      : [];

    const parentOrder = Array.isArray(row.order) ? row.order[0] : row.order;
    const sellerOrder = Array.isArray(row.seller_order) ? row.seller_order[0] : row.seller_order;
    const shop = Array.isArray(row.shop) ? row.shop[0] : row.shop;

    const sortedEvents = rawEvents
      .map((ev: any) => ShipmentMapper.toEventDTO(ev))
      .sort(
        (a: ShipmentEventDTO, b: ShipmentEventDTO) =>
          Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
      );

    return {
      id: row.id,
      shipmentNumber: row.shipmentNumber || row.shipment_number,
      orderId: row.orderId || row.order_id,
      orderNumber: row.orderNumber || parentOrder?.order_number,
      sellerOrderId: row.sellerOrderId || row.seller_order_id,
      sellerOrderNumber: row.sellerOrderNumber || sellerOrder?.seller_order_number,
      shopId: row.shopId || row.shop_id,
      sellerId: row.sellerId || row.seller_id,
      shopName: row.shopName || shop?.name || sellerOrder?.shop_name_snapshot,
      shopLocation: row.shopLocation ?? shop?.location ?? null,
      provider: row.provider || 'mock',
      providerShipmentId: row.providerShipmentId ?? row.provider_shipment_id ?? null,
      providerOrderId: row.providerOrderId ?? row.provider_order_id ?? null,
      courierCode: row.courierCode || row.courier_code,
      courierName: row.courierName || row.courier_name,
      serviceType: row.serviceType || row.service_type || 'surface',
      trackingNumber: row.trackingNumber || row.tracking_number,
      trackingUrl: row.trackingUrl || row.tracking_url,
      labelUrl: row.labelUrl ?? row.label_url ?? `/api/shipments/${row.id}/label`,
      status: row.status,
      shippingCost: Number(row.shippingCost ?? row.shipping_cost ?? 0),
      weightGrams: Number(row.weightGrams ?? row.weight_grams ?? 500),
      dimensionsCm: row.dimensionsCm || row.dimensions_cm || { length: 20, width: 15, height: 10 },
      isCod: Boolean(row.isCod ?? row.is_cod),
      codAmount: Number(row.codAmount ?? row.cod_amount ?? 0),
      pickupScheduledAt: row.pickupScheduledAt ?? row.pickup_scheduled_at ?? null,
      pickupSlot: row.pickupSlot ?? row.pickup_slot ?? null,
      pickupToken: row.pickupToken ?? row.pickup_token ?? null,
      pickedUpAt: row.pickedUpAt ?? row.picked_up_at ?? null,
      estimatedDeliveryAt: row.estimatedDeliveryAt || row.estimated_delivery_at,
      deliveredAt: row.deliveredAt ?? row.delivered_at ?? null,
      deliveryAttempts: Number(row.deliveryAttempts ?? row.delivery_attempts ?? 0),
      maxDeliveryAttempts: Number(row.maxDeliveryAttempts ?? row.max_delivery_attempts ?? 3),
      lastFailureReason: row.lastFailureReason ?? row.last_failure_reason ?? null,
      nextRetryAt: row.nextRetryAt ?? row.next_retry_at ?? null,
      podImageUrl: row.podImageUrl ?? row.pod_image_url ?? null,
      podPublicId: row.podPublicId ?? row.pod_public_id ?? null,
      podReceiverName: row.podReceiverName ?? row.pod_receiver_name ?? null,
      podNotes: row.podNotes ?? row.pod_notes ?? null,
      podCapturedAt: row.podCapturedAt ?? row.pod_captured_at ?? null,
      currentLocation: row.currentLocation ?? row.current_location ?? null,
      notes: row.notes ?? null,
      customerName: row.customerName || parentOrder?.customer_name,
      shippingAddressSnapshot:
        row.shippingAddressSnapshot || parentOrder?.shipping_address_snapshot,
      items: rawItems.map((it: any) => ShipmentMapper.toItemDTO(it)),
      events: sortedEvents,
      createdAt: row.createdAt || row.created_at,
      updatedAt: row.updatedAt || row.updated_at,
    };
  },

  toPublicTrackingDTO(
    shipment: ShipmentDTO,
    includeAuthenticatedDetails: boolean,
  ): PublicTrackingDTO {
    const addr = shipment.shippingAddressSnapshot;
    const isClosed = shipment.status === 'cancelled';

    return {
      trackingNumber: shipment.trackingNumber,
      trackingUrl: shipment.trackingUrl,
      shipmentNumber: shipment.shipmentNumber,
      orderNumber: includeAuthenticatedDetails ? shipment.orderNumber : undefined,
      sellerOrderNumber: includeAuthenticatedDetails ? shipment.sellerOrderNumber : undefined,
      shopName: shipment.shopName,
      courierCode: shipment.courierCode,
      courierName: shipment.courierName,
      serviceType: shipment.serviceType,
      status: shipment.status,
      estimatedDeliveryAt: shipment.estimatedDeliveryAt,
      deliveredAt: shipment.deliveredAt,
      pickupScheduledAt: shipment.pickupScheduledAt,
      pickedUpAt: shipment.pickedUpAt,
      deliveryAttempts: shipment.deliveryAttempts,
      maxDeliveryAttempts: shipment.maxDeliveryAttempts,
      lastFailureReason: shipment.lastFailureReason,
      nextRetryAt: shipment.nextRetryAt,
      currentLocation: shipment.currentLocation,
      destinationSummary: addr
        ? {
            city: addr.city,
            state: addr.state,
            postalCode: addr.postalCode,
            ...(includeAuthenticatedDetails && !isClosed
              ? { recipientName: addr.recipientName }
              : {}),
          }
        : null,
      isAuthenticatedDetail: includeAuthenticatedDetails,
      ...(includeAuthenticatedDetails
        ? {
            podImageUrl: shipment.podImageUrl ?? null,
            podReceiverName: shipment.podReceiverName ?? null,
            podCapturedAt: shipment.podCapturedAt ?? null,
            items: shipment.items,
          }
        : {}),
      events: shipment.events,
    };
  },
};
