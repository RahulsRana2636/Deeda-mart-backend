import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  FinalizeRefundAtomicParams,
  FinalizeRefundAtomicResult,
  ListRefundsQuery,
  PaginatedRefundsDTO,
  RefundAuditLogDTO,
  RefundDTO,
  RefundRepository,
  ReserveRefundAtomicParams,
  ReserveRefundAtomicResult,
  SellerBalanceDTO,
  SellerLedgerEntryDTO,
} from '../../application/ports/RefundRepository.js';
import { mapPostgresRpcError } from '../../../../shared/errors/mapRpcError.js';
import { DomainError } from '../../../../shared/errors/DomainErrors.js';

const REFUND_SELECT = `
  *,
  order:orders (id, order_number, customer_name),
  seller_order:seller_orders (id, seller_order_number, shop_name_snapshot),
  return_request:return_requests (id, return_number),
  dispute:disputes!refunds_dispute_id_fkey (id, dispute_number),
  shop:shops (id, name),
  items:refund_items (*)
`;

function mapRefundRow(row: any): RefundDTO {
  const order = Array.isArray(row.order) ? row.order[0] : row.order;
  const sellerOrder = Array.isArray(row.seller_order) ? row.seller_order[0] : row.seller_order;
  const returnReq = Array.isArray(row.return_request) ? row.return_request[0] : row.return_request;
  const dispute = Array.isArray(row.dispute) ? row.dispute[0] : row.dispute;
  const shop = Array.isArray(row.shop) ? row.shop[0] : row.shop;

  return {
    id: row.id,
    refundNumber: row.refund_number,
    orderId: row.order_id,
    orderNumber: order?.order_number,
    sellerOrderId: row.seller_order_id ?? null,
    sellerOrderNumber: sellerOrder?.seller_order_number ?? null,
    paymentId: row.payment_id ?? null,
    transactionId: row.transaction_id ?? null,
    returnRequestId: row.return_request_id ?? null,
    returnNumber: returnReq?.return_number ?? null,
    disputeId: row.dispute_id ?? null,
    disputeNumber: dispute?.dispute_number ?? null,
    customerId: row.customer_id,
    customerName: order?.customer_name,
    shopId: row.shop_id ?? null,
    shopName: shop?.name ?? sellerOrder?.shop_name_snapshot ?? null,
    sellerId: row.seller_id ?? null,
    refundType: row.refund_type,
    refundChannel: row.refund_channel,
    status: row.status,
    requestedAmount: Number(row.requested_amount || 0),
    approvedAmount: Number(row.approved_amount || 0),
    shippingRefundAmount: Number(row.shipping_refund_amount || 0),
    commissionReversedAmount: Number(row.commission_reversed_amount || 0),
    sellerDebitAmount: Number(row.seller_debit_amount || 0),
    currency: row.currency || 'INR',
    gateway: row.gateway || 'razorpay',
    gatewayRefundId: row.gateway_refund_id ?? null,
    manualPayoutReference: row.manual_payout_reference ?? null,
    payoutDestination: row.payout_destination || {},
    reason: row.reason,
    failureCode: row.failure_code ?? null,
    failureMessage: row.failure_message ?? null,
    retryCount: Number(row.retry_count || 0),
    restockApplied: Boolean(row.restock_applied),
    idempotencyKey: row.idempotency_key,
    requestedBy: row.requested_by ?? null,
    approvedBy: row.approved_by ?? null,
    processedBy: row.processed_by ?? null,
    processedAt: row.processed_at ?? null,
    items: Array.isArray(row.items)
      ? row.items.map((item: any) => ({
          id: item.id,
          orderItemId: item.order_item_id,
          quantity: Number(item.quantity || 0),
          amount: Number(item.amount || 0),
          restockApplied: Boolean(item.restock_applied),
        }))
      : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const createSupabaseRefundRepository = (
  supabase: SupabaseClient,
): RefundRepository => ({
  async reserveRefundAtomically(
    params: ReserveRefundAtomicParams,
  ): Promise<ReserveRefundAtomicResult> {
    const { data, error } = await supabase.rpc('reserve_refund_atomic', {
      p_order_id: params.orderId,
      p_seller_order_id: params.sellerOrderId || null,
      p_return_request_id: params.returnRequestId || null,
      p_dispute_id: params.disputeId || null,
      p_items: params.items || null,
      p_refund_amount: params.refundAmount !== undefined ? params.refundAmount : null,
      p_shipping_refund_amount: params.shippingRefundAmount ?? 0,
      p_refund_type: params.refundType || 'return_partial',
      p_refund_channel: params.refundChannel || null,
      p_reason: params.reason,
      p_payout_destination: params.payoutDestination || {},
      p_actor_id: params.actorId,
      p_actor_role: params.actorRole,
      p_idempotency_key: params.idempotencyKey || null,
    });

    if (error) {
      mapPostgresRpcError(error, 'Failed to reserve refund');
    }

    return data as ReserveRefundAtomicResult;
  },

  async finalizeRefundAtomically(
    params: FinalizeRefundAtomicParams,
  ): Promise<FinalizeRefundAtomicResult> {
    const { data, error } = await supabase.rpc('finalize_refund_atomic', {
      p_refund_id: params.refundId,
      p_gateway_refund_id: params.gatewayRefundId || null,
      p_manual_payout_reference: params.manualPayoutReference || null,
      p_refund_status: params.refundStatus || 'succeeded',
      p_restock: params.restock,
      p_movement_type: params.movementType || 'refund_restock',
      p_actor_id: params.actorId || null,
      p_actor_role: params.actorRole || 'system',
      p_notes: params.notes || null,
      p_gateway_response: params.gatewayResponse || {},
    });

    if (error) {
      mapPostgresRpcError(error, 'Failed to finalize refund');
    }

    return data as FinalizeRefundAtomicResult;
  },

  async markRefundExceptionAtomically(params): Promise<Record<string, unknown>> {
    const { data, error } = await supabase.rpc('mark_refund_exception_atomic', {
      p_refund_id: params.refundId,
      p_failure_code: params.failureCode || null,
      p_failure_message: params.failureMessage || null,
      p_actor_id: params.actorId || null,
      p_actor_role: params.actorRole || 'system',
    });

    if (error) {
      mapPostgresRpcError(error, 'Failed to record refund exception');
    }

    return (data || {}) as Record<string, unknown>;
  },

  async recordSellerOrderSaleAtomically(params): Promise<Record<string, unknown>> {
    const { data, error } = await supabase.rpc('record_seller_order_sale_atomic', {
      p_seller_order_id: params.sellerOrderId,
      p_mark_available: Boolean(params.markAvailable),
      p_actor_id: params.actorId || null,
    });

    if (error) {
      mapPostgresRpcError(error, 'Failed to record seller order sale ledger');
    }

    return (data || {}) as Record<string, unknown>;
  },

  async findRefundById(refundId: string): Promise<RefundDTO | null> {
    const { data, error } = await supabase
      .from('refunds')
      .select(REFUND_SELECT)
      .eq('id', refundId)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to load refund: ${error.message}`);
    }

    return data ? mapRefundRow(data) : null;
  },

  async findRefundByGatewayRefundId(gatewayRefundId: string): Promise<RefundDTO | null> {
    const { data, error } = await supabase
      .from('refunds')
      .select(REFUND_SELECT)
      .eq('gateway_refund_id', gatewayRefundId)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to load refund by gateway refund ID: ${error.message}`);
    }

    return data ? mapRefundRow(data) : null;
  },

  async findRefundByReturnRequestId(returnRequestId: string): Promise<RefundDTO | null> {
    const { data, error } = await supabase
      .from('refunds')
      .select(REFUND_SELECT)
      .eq('return_request_id', returnRequestId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to load refund for return request: ${error.message}`);
    }

    return data ? mapRefundRow(data) : null;
  },

  async listRefunds(query: ListRefundsQuery): Promise<PaginatedRefundsDTO> {
    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(50, Math.max(1, Number(query.limit || 15)));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let req = supabase.from('refunds').select(REFUND_SELECT, { count: 'exact' });
    if (query.customerId) req = req.eq('customer_id', query.customerId);
    if (query.sellerId) req = req.eq('seller_id', query.sellerId);
    if (query.orderId) req = req.eq('order_id', query.orderId);
    if (query.status && query.status !== 'all') {
      const statuses = query.status.split(',').map((s) => s.trim()).filter(Boolean);
      if (statuses.length > 0) req = req.in('status', statuses);
    }
    if (query.search && query.search.trim() !== '') {
      const s = query.search.trim();
      req = req.or(`refund_number.ilike.%${s}%,gateway_refund_id.ilike.%${s}%,manual_payout_reference.ilike.%${s}%,reason.ilike.%${s}%`);
    }

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      throw new DomainError(`Failed to list refunds: ${error.message}`);
    }

    const total = count ?? 0;
    return {
      refunds: (data || []).map(mapRefundRow),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async listAuditLogs(query) {
    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit || 25)));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let req = supabase
      .from('refund_audit_logs')
      .select(
        `
        *,
        refund:refunds (id, refund_number),
        order:orders (id, order_number)
      `,
        { count: 'exact' },
      );

    if (query.refundId) req = req.eq('refund_id', query.refundId);
    if (query.orderId) req = req.eq('order_id', query.orderId);

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      throw new DomainError(`Failed to list refund audit logs: ${error.message}`);
    }

    const logs: RefundAuditLogDTO[] = (data || []).map((row: any) => {
      const refund = Array.isArray(row.refund) ? row.refund[0] : row.refund;
      const order = Array.isArray(row.order) ? row.order[0] : row.order;
      return {
        id: row.id,
        refundId: row.refund_id,
        refundNumber: refund?.refund_number,
        orderId: row.order_id,
        orderNumber: order?.order_number,
        action: row.action,
        previousStatus: row.previous_status ?? null,
        newStatus: row.new_status,
        amount: Number(row.amount || 0),
        actorId: row.actor_id ?? null,
        actorRole: row.actor_role || 'system',
        notes: row.notes ?? null,
        createdAt: row.created_at,
      };
    });

    const total = count ?? 0;
    return {
      logs,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getSellerBalancesAndLedger(params) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let balReq = supabase
      .from('seller_balances')
      .select(`*, shop:shops (id, name)`);
    if (params.sellerId) balReq = balReq.eq('seller_id', params.sellerId);
    if (params.shopId) balReq = balReq.eq('shop_id', params.shopId);

    const { data: balRows, error: balErr } = await balReq;
    if (balErr) {
      throw new DomainError(`Failed to load seller balances: ${balErr.message}`);
    }

    const balances: SellerBalanceDTO[] = (balRows || []).map((b: any) => {
      const shop = Array.isArray(b.shop) ? b.shop[0] : b.shop;
      return {
        shopId: b.shop_id,
        shopName: shop?.name,
        sellerId: b.seller_id,
        currency: b.currency || 'INR',
        pendingBalance: Number(b.pending_balance || 0),
        availableBalance: Number(b.available_balance || 0),
        reservedForRefunds: Number(b.reserved_for_refunds || 0),
        totalGrossSales: Number(b.total_gross_sales || 0),
        totalCommissionCharged: Number(b.total_commission_charged || 0),
        totalRefunded: Number(b.total_refunded || 0),
        totalCommissionReversed: Number(b.total_commission_reversed || 0),
        totalSettled: Number(b.total_settled || 0),
        updatedAt: b.updated_at,
      };
    });

    let ledReq = supabase.from('seller_ledger_entries').select('*', { count: 'exact' });
    if (params.sellerId) ledReq = ledReq.eq('seller_id', params.sellerId);
    if (params.shopId) ledReq = ledReq.eq('shop_id', params.shopId);

    const { data: ledRows, count, error: ledErr } = await ledReq
      .order('created_at', { ascending: false })
      .range(from, to);

    if (ledErr) {
      throw new DomainError(`Failed to load seller ledger: ${ledErr.message}`);
    }

    const ledger: SellerLedgerEntryDTO[] = (ledRows || []).map((e: any) => ({
      id: e.id,
      shopId: e.shop_id,
      sellerId: e.seller_id,
      orderId: e.order_id ?? null,
      sellerOrderId: e.seller_order_id ?? null,
      refundId: e.refund_id ?? null,
      disputeId: e.dispute_id ?? null,
      entryType: e.entry_type,
      grossAmount: Number(e.gross_amount || 0),
      commissionAmount: Number(e.commission_amount || 0),
      netAmount: Number(e.net_amount || 0),
      balanceAfter: Number(e.balance_after || 0),
      currency: e.currency || 'INR',
      notes: e.notes ?? null,
      createdAt: e.created_at,
    }));

    const total = count ?? 0;
    return {
      balances,
      ledger,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },
});
