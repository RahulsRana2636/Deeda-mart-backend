import type {
  DisputeDTO,
  DisputeEvidenceDTO,
  DisputeMessageDTO,
} from '../../application/dto/DisputeDTO.js';

export const DisputeMapper = {
  toDTO(row: any, includeInternalNotes = false): DisputeDTO {
    const order = Array.isArray(row.order) ? row.order[0] : row.order;
    const sellerOrder = Array.isArray(row.seller_order) ? row.seller_order[0] : row.seller_order;
    const returnReq = Array.isArray(row.return_request) ? row.return_request[0] : row.return_request;
    const shop = Array.isArray(row.shop) ? row.shop[0] : row.shop;

    const rawMessages = Array.isArray(row.messages || row.dispute_messages)
      ? row.messages || row.dispute_messages
      : [];

    const messages: DisputeMessageDTO[] = rawMessages
      .filter((msg: any) => includeInternalNotes || !msg.is_internal_admin_note)
      .sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
      .map((msg: any) => ({
        id: msg.id,
        senderId: msg.sender_id ?? null,
        senderRole: msg.sender_role,
        message: msg.message,
        isInternalAdminNote: Boolean(msg.is_internal_admin_note),
        createdAt: msg.created_at,
      }));

    const evidence: DisputeEvidenceDTO[] = Array.isArray(row.evidence || row.dispute_evidence)
      ? (row.evidence || row.dispute_evidence).map((ev: any) => ({
          id: ev.id,
          messageId: ev.message_id ?? null,
          uploadedBy: ev.uploaded_by ?? null,
          uploaderRole: ev.uploader_role || 'customer',
          imageUrl: ev.image_url,
          publicId: ev.public_id ?? null,
          caption: ev.caption ?? null,
          createdAt: ev.created_at,
        }))
      : [];

    return {
      id: row.id,
      disputeNumber: row.dispute_number,
      orderId: row.order_id,
      orderNumber: order?.order_number ?? row.order_number,
      sellerOrderId: row.seller_order_id ?? null,
      sellerOrderNumber: sellerOrder?.seller_order_number ?? null,
      returnRequestId: row.return_request_id ?? null,
      returnNumber: returnReq?.return_number ?? null,
      refundId: row.refund_id ?? null,
      customerId: row.customer_id,
      customerName: order?.customer_name ?? row.customer_name,
      shopId: row.shop_id ?? null,
      shopName: shop?.name ?? sellerOrder?.shop_name_snapshot ?? null,
      sellerId: row.seller_id ?? null,
      category: row.category,
      title: row.title,
      description: row.description,
      claimedAmount: Number(row.claimed_amount || 0),
      currency: row.currency || 'INR',
      status: row.status,
      priority: row.priority || 'normal',
      resolutionNotes: row.resolution_notes ?? null,
      resolvedAmount:
        row.resolved_amount !== null && row.resolved_amount !== undefined
          ? Number(row.resolved_amount)
          : null,
      resolvedBy: row.resolved_by ?? null,
      resolvedAt: row.resolved_at ?? null,
      overrideReturnDecision: Boolean(row.override_return_decision),
      messages,
      evidence,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },
};
