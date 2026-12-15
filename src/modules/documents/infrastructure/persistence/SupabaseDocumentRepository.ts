import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DocumentOrderContext,
  DocumentRefundContext,
  DocumentRepository,
  GstSummaryRow,
  IssueDocumentParams,
  IssueDocumentResult,
  ListDocumentsQuery,
  PaginatedDocumentsResult,
} from '../../application/ports/DocumentRepository.js';
import type {
  DocumentDTO,
  DocumentEventDTO,
  DocumentEventType,
  DocumentLineItemDTO,
  DocumentType,
  GstRegistrationType,
} from '../../domain/entities/Document.js';
import { DomainError } from '../../../../shared/errors/DomainErrors.js';
import { extractStateCodeFromGstin, resolveIndianState } from '../../domain/services/IndianGstRegistry.js';

function mapLineItem(row: any): DocumentLineItemDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    orderItemId: row.order_item_id ?? null,
    productId: row.product_id ?? null,
    lineNumber: Number(row.line_number || 1),
    description: row.description,
    sku: row.sku ?? null,
    hsnCode: row.hsn_code ?? null,
    quantity: Number(row.quantity || 1),
    unitPrice: Number(row.unit_price || 0),
    discountAmount: Number(row.discount_amount || 0),
    taxableAmount: Number(row.taxable_amount || 0),
    gstRate: Number(row.gst_rate || 0),
    cgstAmount: Number(row.cgst_amount || 0),
    sgstAmount: Number(row.sgst_amount || 0),
    igstAmount: Number(row.igst_amount || 0),
    totalTaxAmount: Number(row.total_tax_amount || 0),
    lineTotal: Number(row.line_total || 0),
  };
}

function mapEvent(row: any): DocumentEventDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    eventType: row.event_type,
    actorId: row.actor_id ?? null,
    actorRole: row.actor_role || 'system',
    channel: row.channel || 'api',
    ipAddress: row.ip_address ?? null,
    userAgent: row.user_agent ?? null,
    metadata: row.metadata || {},
    createdAt: row.created_at,
  };
}

function mapDocument(row: any): DocumentDTO {
  return {
    id: row.id,
    documentNumber: row.document_number,
    documentType: row.document_type,
    financialYear: row.financial_year,
    sequenceNumber: Number(row.sequence_number || 1),
    status: row.status,
    issuerType: row.issuer_type,
    issuerId: row.issuer_id,
    issuerName: row.issuer_name,
    issuerGstin: row.issuer_gstin ?? null,
    issuerStateCode: row.issuer_state_code ?? null,
    recipientUserId: row.recipient_user_id,
    recipientName: row.recipient_name,
    recipientGstin: row.recipient_gstin ?? null,
    orderId: row.order_id ?? null,
    sellerOrderId: row.seller_order_id ?? null,
    paymentId: row.payment_id ?? null,
    transactionId: row.transaction_id ?? null,
    refundId: row.refund_id ?? null,
    parentDocumentId: row.parent_document_id ?? null,
    currency: row.currency || 'INR',
    subtotalAmount: Number(row.subtotal_amount || 0),
    discountAmount: Number(row.discount_amount || 0),
    shippingAmount: Number(row.shipping_amount || 0),
    taxableAmount: Number(row.taxable_amount || 0),
    cgstAmount: Number(row.cgst_amount || 0),
    sgstAmount: Number(row.sgst_amount || 0),
    igstAmount: Number(row.igst_amount || 0),
    totalTaxAmount: Number(row.total_tax_amount || 0),
    grandTotalAmount: Number(row.grand_total_amount || 0),
    placeOfSupplyState: row.place_of_supply_state ?? null,
    placeOfSupplyCode: row.place_of_supply_code ?? null,
    isInterState: Boolean(row.is_inter_state),
    isUtgst: Boolean(row.is_utgst),
    isGstApplicable: Boolean(row.is_gst_applicable),
    snapshotData: row.snapshot_data,
    contentHash: row.content_hash,
    issuedAt: row.issued_at,
    emailSentAt: row.email_sent_at ?? null,
    cancelledAt: row.cancelled_at ?? null,
    cancellationReason: row.cancellation_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lineItems: Array.isArray(row.line_items) ? row.line_items.map(mapLineItem) : undefined,
    events: Array.isArray(row.events) ? row.events.map(mapEvent) : undefined,
  };
}

export const createSupabaseDocumentRepository = (
  supabase: SupabaseClient,
): DocumentRepository => ({
  async issueDocumentAtomically(params: IssueDocumentParams): Promise<IssueDocumentResult> {
    const { data, error } = await supabase.rpc('issue_document_atomic', {
      p_idempotency_key: params.idempotencyKey,
      p_document_type: params.documentType,
      p_financial_year: params.financialYear,
      p_series_prefix: params.seriesPrefix,
      p_issuer_type: params.issuerType,
      p_issuer_id: params.issuerId,
      p_issuer_name: params.issuerName,
      p_issuer_gstin: params.issuerGstin || null,
      p_issuer_state_code: params.issuerStateCode || null,
      p_recipient_user_id: params.recipientUserId,
      p_recipient_name: params.recipientName,
      p_recipient_gstin: params.recipientGstin || null,
      p_order_id: params.orderId || null,
      p_seller_order_id: params.sellerOrderId || null,
      p_payment_id: params.paymentId || null,
      p_transaction_id: params.transactionId || null,
      p_refund_id: params.refundId || null,
      p_parent_document_id: params.parentDocumentId || null,
      p_currency: params.currency || 'INR',
      p_subtotal_amount: params.subtotalAmount,
      p_discount_amount: params.discountAmount,
      p_shipping_amount: params.shippingAmount,
      p_taxable_amount: params.taxableAmount,
      p_cgst_amount: params.cgstAmount,
      p_sgst_amount: params.sgstAmount,
      p_igst_amount: params.igstAmount,
      p_total_tax_amount: params.totalTaxAmount,
      p_grand_total_amount: params.grandTotalAmount,
      p_place_of_supply_state: params.placeOfSupplyState || null,
      p_place_of_supply_code: params.placeOfSupplyCode || null,
      p_is_inter_state: params.isInterState,
      p_is_utgst: params.isUtgst,
      p_is_gst_applicable: params.isGstApplicable,
      p_snapshot_data: params.snapshotData,
      p_content_hash: params.contentHash,
      p_line_items: params.lineItems,
      p_actor_id: params.actorId || null,
      p_actor_role: params.actorRole || 'system',
    });

    if (error) {
      throw new DomainError(`Failed to issue document: ${error.message}`);
    }

    return data as IssueDocumentResult;
  },

  async findById(documentId: string): Promise<DocumentDTO | null> {
    const { data, error } = await supabase
      .from('documents')
      .select(`
        *,
        line_items:document_line_items (*)
      `)
      .eq('id', documentId)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to fetch document: ${error.message}`);
    }
    return data ? mapDocument(data) : null;
  },

  async findByOrderId(orderId: string): Promise<DocumentDTO[]> {
    const { data, error } = await supabase
      .from('documents')
      .select(`
        *,
        line_items:document_line_items (*)
      `)
      .eq('order_id', orderId)
      .order('created_at', { ascending: true });

    if (error) {
      throw new DomainError(`Failed to fetch order documents: ${error.message}`);
    }
    return (data || []).map(mapDocument);
  },

  async findActiveSellerInvoice(sellerOrderId: string): Promise<DocumentDTO | null> {
    const { data, error } = await supabase
      .from('documents')
      .select(`
        *,
        line_items:document_line_items (*)
      `)
      .eq('seller_order_id', sellerOrderId)
      .in('document_type', ['seller_tax_invoice', 'seller_bill_of_supply', 'seller_retail_invoice'])
      .eq('status', 'issued')
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to fetch seller invoice: ${error.message}`);
    }
    return data ? mapDocument(data) : null;
  },

  async findEventsByDocumentId(documentId: string): Promise<DocumentEventDTO[]> {
    const { data, error } = await supabase
      .from('document_events')
      .select('*')
      .eq('document_id', documentId)
      .order('created_at', { ascending: false });

    if (error) {
      throw new DomainError(`Failed to fetch document audit events: ${error.message}`);
    }
    return (data || []).map(mapEvent);
  },

  async listDocuments(query: ListDocumentsQuery): Promise<PaginatedDocumentsResult> {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 15));
    const offset = (page - 1) * limit;

    let shopIdsForSeller: string[] | null = null;
    if (query.sellerId) {
      const { data: shops, error: shopErr } = await supabase
        .from('shops')
        .select('id')
        .eq('owner_id', query.sellerId);

      if (shopErr) {
        throw new DomainError(`Failed to resolve seller shops: ${shopErr.message}`);
      }
      shopIdsForSeller = (shops || []).map((s: any) => s.id);
      if (shopIdsForSeller.length === 0) {
        return { documents: [], total: 0, page, limit, totalPages: 1 };
      }
    }

    let req = supabase
      .from('documents')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (query.recipientUserId) {
      req = req.eq('recipient_user_id', query.recipientUserId);
    }
    if (shopIdsForSeller) {
      req = req.eq('issuer_type', 'shop').in('issuer_id', shopIdsForSeller);
    }
    if (query.issuerId) {
      req = req.eq('issuer_id', query.issuerId);
    }
    if (query.orderId) {
      req = req.eq('order_id', query.orderId);
    }
    if (query.documentType && query.documentType !== 'all') {
      req = req.eq('document_type', query.documentType);
    }
    if (query.financialYear) {
      req = req.eq('financial_year', query.financialYear);
    }
    if (query.status) {
      req = req.eq('status', query.status);
    }
    if (query.startDate) {
      req = req.gte('issued_at', query.startDate);
    }
    if (query.endDate) {
      req = req.lte('issued_at', query.endDate);
    }
    if (query.search && query.search.trim()) {
      const term = query.search.trim();
      req = req.or(
        `document_number.ilike.%${term}%,issuer_name.ilike.%${term}%,recipient_name.ilike.%${term}%`,
      );
    }

    const { data, error, count } = await req;
    if (error) {
      throw new DomainError(`Failed to list documents: ${error.message}`);
    }

    const total = count || 0;
    return {
      documents: (data || []).map(mapDocument),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getGstSummary(params): Promise<GstSummaryRow[]> {
    let shopIdsForSeller: string[] | null = null;
    if (params.sellerId) {
      const { data: shops, error: shopErr } = await supabase
        .from('shops')
        .select('id')
        .eq('owner_id', params.sellerId);
      if (shopErr) {
        throw new DomainError(`Failed to resolve seller shops: ${shopErr.message}`);
      }
      shopIdsForSeller = (shops || []).map((s: any) => s.id);
      if (shopIdsForSeller.length === 0) return [];
    }

    let req = supabase
      .from('documents')
      .select(
        'financial_year, document_type, taxable_amount, cgst_amount, sgst_amount, igst_amount, total_tax_amount, grand_total_amount',
      )
      .eq('status', 'issued')
      .in('document_type', [
        'seller_tax_invoice',
        'seller_bill_of_supply',
        'seller_retail_invoice',
        'credit_note',
      ]);

    if (shopIdsForSeller) {
      req = req.eq('issuer_type', 'shop').in('issuer_id', shopIdsForSeller);
    }
    if (params.issuerId) {
      req = req.eq('issuer_id', params.issuerId);
    }
    if (params.financialYear) {
      req = req.eq('financial_year', params.financialYear);
    }
    if (params.startDate) {
      req = req.gte('issued_at', params.startDate);
    }
    if (params.endDate) {
      req = req.lte('issued_at', params.endDate);
    }

    const { data, error } = await req;
    if (error) {
      throw new DomainError(`Failed to fetch GST summary: ${error.message}`);
    }

    const groups = new Map<string, GstSummaryRow>();
    const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

    for (const row of data || []) {
      const key = `${row.financial_year}:${row.document_type}`;
      const curr = groups.get(key) || {
        financialYear: row.financial_year,
        documentType: row.document_type as DocumentType,
        documentCount: 0,
        taxableAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        totalTaxAmount: 0,
        grandTotalAmount: 0,
      };
      curr.documentCount += 1;
      curr.taxableAmount = round(curr.taxableAmount + Number(row.taxable_amount || 0));
      curr.cgstAmount = round(curr.cgstAmount + Number(row.cgst_amount || 0));
      curr.sgstAmount = round(curr.sgstAmount + Number(row.sgst_amount || 0));
      curr.igstAmount = round(curr.igstAmount + Number(row.igst_amount || 0));
      curr.totalTaxAmount = round(curr.totalTaxAmount + Number(row.total_tax_amount || 0));
      curr.grandTotalAmount = round(curr.grandTotalAmount + Number(row.grand_total_amount || 0));
      groups.set(key, curr);
    }

    return Array.from(groups.values());
  },

  async recordEvent(params: {
    documentId: string;
    eventType: DocumentEventType;
    actorId?: string | null;
    actorRole?: string;
    channel?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<string> {
    const { data, error } = await supabase.rpc('record_document_event_atomic', {
      p_document_id: params.documentId,
      p_event_type: params.eventType,
      p_actor_id: params.actorId || null,
      p_actor_role: params.actorRole || 'system',
      p_channel: params.channel || 'api',
      p_ip_address: params.ipAddress || null,
      p_user_agent: params.userAgent || null,
      p_metadata: params.metadata || {},
    });

    if (error) {
      throw new DomainError(`Failed to record document event: ${error.message}`);
    }
    return String(data);
  },

  async getOrderContext(orderId: string): Promise<DocumentOrderContext | null> {
    const { data: order, error } = await supabase
      .from('orders')
      .select(`
        *,
        seller_orders:seller_orders (
          *,
          items:order_items (*)
        )
      `)
      .eq('id', orderId)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to load order context for document: ${error.message}`);
    }
    if (!order) return null;

    const [{ data: userRow }, { data: paymentRow }] = await Promise.all([
      supabase.from('users').select('id, email').eq('id', order.user_id).maybeSingle(),
      supabase
        .from('payments')
        .select('*')
        .eq('order_id', order.id)
        .maybeSingle(),
    ]);

    let latestTxId: string | null = null;
    if (paymentRow?.id) {
      const { data: txRow } = await supabase
        .from('transactions')
        .select('id')
        .eq('payment_id', paymentRow.id)
        .eq('type', 'capture')
        .eq('status', 'succeeded')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      latestTxId = txRow?.id || null;
    }

    const shopIds = Array.from(
      new Set((order.seller_orders || []).map((so: any) => so.shop_id).filter(Boolean)),
    );
    const shopsMap = new Map<string, any>();
    if (shopIds.length > 0) {
      const { data: shopRows } = await supabase
        .from('shops')
        .select(
          'id, name, legal_name, gstin, gst_registration_type, pan, state, state_code, registered_address, location, commission_rate_bps',
        )
        .in('id', shopIds);
      for (const sh of shopRows || []) {
        shopsMap.set(sh.id, sh);
      }
    }

    const productIds = Array.from(
      new Set(
        (order.seller_orders || [])
          .flatMap((so: any) => (so.items || []).map((it: any) => it.product_id))
          .filter(Boolean),
      ),
    );
    const productsMap = new Map<string, any>();
    if (productIds.length > 0) {
      const { data: prodRows } = await supabase
        .from('products')
        .select('id, hsn_code, gst_rate, tax_category, is_tax_inclusive')
        .in('id', productIds);
      for (const p of prodRows || []) {
        productsMap.set(p.id, p);
      }
    }

    const addrSnap = order.shipping_address_snapshot || {};
    const resolvedPos = resolveIndianState(order.place_of_supply_state || addrSnap.state);

    return {
      orderId: order.id,
      orderNumber: order.order_number,
      userId: order.user_id,
      status: order.status,
      paymentStatus: order.payment_status,
      paymentMethod: order.payment_method ?? paymentRow?.payment_method ?? null,
      currency: order.currency || 'INR',
      subtotal: Number(order.subtotal || 0),
      discountTotal: Number(order.discount_total || 0),
      couponDiscountTotal: Number(order.coupon_discount_total || 0),
      couponCodeSnapshot: order.coupon_code_snapshot ?? null,
      shippingTotal: Number(order.shipping_total || 0),
      taxTotal: Number(order.tax_total || 0),
      grandTotal: Number(order.grand_total || 0),
      customerName: order.customer_name,
      customerPhone: order.customer_phone ?? null,
      customerEmail: userRow?.email ?? null,
      buyerGstin: order.buyer_gstin ?? null,
      buyerBusinessName: order.buyer_business_name ?? null,
      placeOfSupplyState: order.place_of_supply_state || resolvedPos?.name || addrSnap.state || null,
      placeOfSupplyCode: order.place_of_supply_code || resolvedPos?.code || null,
      shippingAddressSnapshot: addrSnap,
      createdAt: order.created_at,
      payment: paymentRow
        ? {
            id: paymentRow.id,
            gateway: paymentRow.gateway || 'razorpay',
            gatewayOrderId: paymentRow.gateway_order_id ?? null,
            gatewayPaymentId: paymentRow.gateway_payment_id ?? null,
            paymentMethod: paymentRow.payment_method ?? null,
            amount: Number(paymentRow.amount || 0),
            currency: paymentRow.currency || 'INR',
            status: paymentRow.status,
            paidAt: paymentRow.paid_at ?? null,
            transactionId: latestTxId,
          }
        : null,
      sellerOrders: (order.seller_orders || []).map((so: any) => {
        const shop = shopsMap.get(so.shop_id) || {};
        const gstin = so.seller_gstin_snapshot || shop.gstin || null;
        const regType: GstRegistrationType =
          (so.seller_registration_type_snapshot as GstRegistrationType) ||
          (shop.gst_registration_type as GstRegistrationType) ||
          (gstin ? 'regular' : 'unregistered');
        const stateCode =
          so.seller_state_code_snapshot ||
          shop.state_code ||
          extractStateCodeFromGstin(gstin) ||
          resolveIndianState(shop.state || shop.location)?.code ||
          null;

        return {
          id: so.id,
          sellerOrderNumber: so.seller_order_number,
          shopId: so.shop_id,
          sellerId: so.seller_id,
          shopNameSnapshot: so.shop_name_snapshot,
          sellerLegalName:
            so.seller_legal_name_snapshot || shop.legal_name || shop.name || so.shop_name_snapshot,
          sellerGstin: gstin,
          sellerPan: so.seller_pan_snapshot || shop.pan || null,
          sellerState: so.seller_state_snapshot || shop.state || shop.location || null,
          sellerStateCode: stateCode,
          sellerAddress:
            so.seller_address_snapshot || shop.registered_address || shop.location || null,
          sellerRegistrationType: regType,
          status: so.status,
          subtotal: Number(so.subtotal || 0),
          discountTotal: Number(so.discount_total || 0),
          couponDiscountTotal: Number(so.coupon_discount_total || 0),
          shippingTotal: Number(so.shipping_total || 0),
          taxTotal: Number(so.tax_total || 0),
          taxableAmount: Number(so.taxable_amount || 0),
          cgstAmount: Number(so.cgst_amount || 0),
          sgstAmount: Number(so.sgst_amount || 0),
          igstAmount: Number(so.igst_amount || 0),
          totalAmount: Number(so.total_amount || 0),
          commissionRateBps: Number(so.commission_rate_bps ?? shop.commission_rate_bps ?? 1000),
          commissionAmount: Number(so.commission_amount || 0),
          items: (so.items || []).map((it: any) => {
            const prod = productsMap.get(it.product_id) || {};
            return {
              id: it.id,
              productId: it.product_id ?? null,
              productName: it.product_name,
              productSku: it.product_sku ?? null,
              hsnCode: it.hsn_code_snapshot ?? prod.hsn_code ?? null,
              gstRate: Number(it.gst_rate_snapshot ?? prod.gst_rate ?? 0),
              taxCategory: it.tax_category_snapshot || prod.tax_category || 'taxable',
              isTaxInclusive:
                it.is_tax_inclusive_snapshot !== undefined
                  ? Boolean(it.is_tax_inclusive_snapshot)
                  : prod.is_tax_inclusive !== false,
              selectedVariant: it.selected_variant || {},
              unitPrice: Number(it.unit_price || 0),
              quantity: Number(it.quantity || 1),
              discountAmount: Number(it.discount_amount || 0),
              taxAmount: Number(it.tax_amount || 0),
              taxableAmount: Number(it.taxable_amount || 0),
              cgstAmount: Number(it.cgst_amount || 0),
              sgstAmount: Number(it.sgst_amount || 0),
              igstAmount: Number(it.igst_amount || 0),
              lineTotal: Number(it.line_total || 0),
            };
          }),
        };
      }),
    };
  },

  async getRefundContext(refundId: string): Promise<DocumentRefundContext | null> {
    const { data, error } = await supabase
      .from('refunds')
      .select(`
        *,
        items:refund_items (*)
      `)
      .eq('id', refundId)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to fetch refund context: ${error.message}`);
    }
    if (!data) return null;

    return {
      refundId: data.id,
      refundNumber: data.refund_number,
      orderId: data.order_id,
      sellerOrderId: data.seller_order_id ?? null,
      paymentId: data.payment_id ?? null,
      transactionId: data.transaction_id ?? null,
      customerId: data.customer_id,
      shopId: data.shop_id ?? null,
      sellerId: data.seller_id ?? null,
      refundType: data.refund_type,
      refundChannel: data.refund_channel,
      status: data.status,
      approvedAmount: Number(data.approved_amount || 0),
      shippingRefundAmount: Number(data.shipping_refund_amount || 0),
      currency: data.currency || 'INR',
      gatewayRefundId: data.gateway_refund_id ?? null,
      manualPayoutReference: data.manual_payout_reference ?? null,
      reason: data.reason,
      processedAt: data.processed_at ?? null,
      createdAt: data.created_at,
      items: (data.items || []).map((ri: any) => ({
        orderItemId: ri.order_item_id,
        quantity: Number(ri.quantity || 1),
        amount: Number(ri.amount || 0),
      })),
    };
  },

  async getUserEmail(userId: string): Promise<string | null> {
    const { data, error } = await supabase
      .from('users')
      .select('email')
      .eq('id', userId)
      .maybeSingle();
    if (error) return null;
    return data?.email || null;
  },
});
