import type {
  ReturnEventDTO,
  ReturnEvidenceDTO,
  ReturnItemDTO,
  ReturnRequestDTO,
} from '../../application/dto/ReturnDTO.js';

export const ReturnMapper = {
  toDTO(row: any): ReturnRequestDTO {
    const order = Array.isArray(row.order) ? row.order[0] : row.order;
    const sellerOrder = Array.isArray(row.seller_order) ? row.seller_order[0] : row.seller_order;
    const shop = Array.isArray(row.shop) ? row.shop[0] : row.shop;

    const items: ReturnItemDTO[] = Array.isArray(row.items || row.return_items)
      ? (row.items || row.return_items).map((item: any) => ({
          id: item.id,
          orderItemId: item.order_item_id,
          productId: item.product_id ?? null,
          productName: item.product_name,
          quantity: Number(item.quantity || 0),
          unitPrice: Number(item.unit_price || 0),
          refundableLineAmount: Number(item.refundable_line_amount || 0),
          replacementProductId: item.replacement_product_id ?? null,
          replacementVariant: item.replacement_variant || {},
          restockedQuantity: Number(item.restocked_quantity || 0),
        }))
      : [];

    const evidence: ReturnEvidenceDTO[] = Array.isArray(row.evidence || row.return_evidence)
      ? (row.evidence || row.return_evidence).map((ev: any) => ({
          id: ev.id,
          uploadedBy: ev.uploaded_by ?? null,
          uploaderRole: ev.uploader_role || 'customer',
          imageUrl: ev.image_url,
          publicId: ev.public_id ?? null,
          caption: ev.caption ?? null,
          createdAt: ev.created_at,
        }))
      : [];

    const events: ReturnEventDTO[] = Array.isArray(row.events || row.return_events)
      ? [...(row.events || row.return_events)]
          .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
          .map((ev: any) => ({
            id: ev.id,
            previousStatus: ev.previous_status ?? null,
            newStatus: ev.new_status,
            actorId: ev.actor_id ?? null,
            actorRole: ev.actor_role || 'system',
            notes: ev.notes ?? null,
            createdAt: ev.created_at,
          }))
      : [];

    return {
      id: row.id,
      returnNumber: row.return_number,
      orderId: row.order_id,
      orderNumber: order?.order_number ?? row.order_number,
      sellerOrderId: row.seller_order_id,
      sellerOrderNumber: sellerOrder?.seller_order_number ?? row.seller_order_number,
      shopId: row.shop_id,
      shopName: shop?.name ?? sellerOrder?.shop_name_snapshot ?? row.shop_name,
      sellerId: row.seller_id,
      customerId: row.customer_id,
      customerName: order?.customer_name ?? row.customer_name,
      resolutionType: row.resolution_type,
      reasonCode: row.reason_code,
      reasonDetails: row.reason_details ?? null,
      status: row.status,
      rejectionReason: row.rejection_reason ?? null,
      sellerNotes: row.seller_notes ?? null,
      adminOverrideReason: row.admin_override_reason ?? null,
      overriddenBy: row.overridden_by ?? null,
      overriddenAt: row.overridden_at ?? null,
      inspectionCondition: row.inspection_condition ?? null,
      inspectionNotes: row.inspection_notes ?? null,
      inspectedAt: row.inspected_at ?? null,
      restockEligible: Boolean(row.restock_eligible),
      restockApplied: Boolean(row.restock_applied),
      reverseCourierName: row.reverse_courier_name ?? null,
      reverseTrackingNumber: row.reverse_tracking_number ?? null,
      pickupScheduledAt: row.pickup_scheduled_at ?? null,
      receivedAt: row.received_at ?? null,
      replacementShipmentId: row.replacement_shipment_id ?? null,
      replacementNotes: row.replacement_notes ?? null,
      requestedRefundAmount: Number(row.requested_refund_amount || 0),
      approvedRefundAmount:
        row.approved_refund_amount !== null && row.approved_refund_amount !== undefined
          ? Number(row.approved_refund_amount)
          : null,
      currency: row.currency || 'INR',
      payoutDestination: row.payout_destination || {},
      items,
      evidence,
      events,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },
};
