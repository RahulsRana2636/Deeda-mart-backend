import type { SupabaseClient } from '@supabase/supabase-js';
import type { FinanceRepository, PaginatedResult } from '../../application/ports/FinanceRepository.js';
import {
  maskAccountNumber,
  roundCurrency,
  type CommissionRateAuditLog,
  type CommissionReportRow,
  type FinancialTransactionRow,
  type PayoutAccountType,
  type PayoutAccountVerificationStatus,
  type PayoutMethod,
  type PlatformFinanceSettings,
  type PlatformLedgerEntry,
  type SellerBalance,
  type SellerLedgerEntry,
  type SellerPayoutAccount,
  type SettlementAuditLog,
  type SettlementRequest,
} from '../../domain/entities/FinanceEntities.js';
import { DomainError, NotFoundError } from '../../../../shared/errors/DomainErrors.js';
import { mapPostgresRpcError } from '../../../../shared/errors/mapRpcError.js';

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const parsePagination = (page?: number, limit?: number) => {
  const safePage = Math.max(1, Number(page || DEFAULT_PAGE));
  const safeLimit = Math.min(MAX_LIMIT, Math.max(1, Number(limit || DEFAULT_LIMIT)));
  const from = (safePage - 1) * safeLimit;
  const to = from + safeLimit - 1;
  return { page: safePage, limit: safeLimit, from, to };
};

const mapPayoutAccount = (row: any): SellerPayoutAccount => {
  const shop = Array.isArray(row.shop) ? row.shop[0] : row.shop;
  return {
    id: row.id,
    shopId: row.shop_id,
    shopName: shop?.name,
    sellerId: row.seller_id,
    accountType: row.account_type,
    accountHolderName: row.account_holder_name,
    bankName: row.bank_name ?? null,
    accountNumberMasked: maskAccountNumber(row.account_number),
    ifscCode: row.ifsc_code ?? null,
    upiId: row.upi_id ?? null,
    isPrimary: Boolean(row.is_primary),
    verificationStatus: row.verification_status || 'pending',
    rejectionReason: row.rejection_reason ?? null,
    verifiedAt: row.verified_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const fetchSellerContactsMap = async (
  supabase: SupabaseClient,
  sellerIds: string[],
): Promise<Map<string, { name?: string; email?: string }>> => {
  const uniqueIds = Array.from(new Set(sellerIds.filter(Boolean)));
  const map = new Map<string, { name?: string; email?: string }>();
  if (uniqueIds.length === 0) return map;

  const [{ data: usersData }, { data: profilesData }] = await Promise.all([
    supabase.from('users').select('id, email').in('id', uniqueIds),
    supabase.from('profiles').select('id, name').in('id', uniqueIds),
  ]);

  for (const u of usersData || []) {
    map.set(u.id, { email: u.email ?? undefined });
  }
  for (const p of profilesData || []) {
    const prev = map.get(p.id) || {};
    map.set(p.id, { ...prev, name: p.name ?? undefined });
  }
  return map;
};

const mapSettlement = (
  row: any,
  contactsMap: Map<string, { name?: string; email?: string }>,
  auditLogs?: SettlementAuditLog[],
): SettlementRequest => {
  const shop = Array.isArray(row.shop) ? row.shop[0] : row.shop;
  const contact = contactsMap.get(row.seller_id);
  return {
    id: row.id,
    settlementNumber: row.settlement_number,
    shopId: row.shop_id,
    shopName: shop?.name,
    sellerId: row.seller_id,
    sellerName: contact?.name,
    sellerEmail: contact?.email,
    payoutAccountId: row.payout_account_id ?? null,
    payoutDestinationSnapshot: row.payout_destination_snapshot || {},
    payoutMethod: row.payout_method || 'bank_transfer',
    requestedAmount: Number(row.requested_amount || 0),
    approvedAmount: row.approved_amount !== null && row.approved_amount !== undefined ? Number(row.approved_amount) : null,
    payoutFeeAmount: Number(row.payout_fee_amount || 0),
    netPayoutAmount: Number(row.net_payout_amount || 0),
    currency: row.currency || 'INR',
    status: row.status,
    gateway: row.gateway || 'manual',
    payoutReference: row.payout_reference ?? null,
    sellerNotes: row.seller_notes ?? null,
    adminNotes: row.admin_notes ?? null,
    rejectionReason: row.rejection_reason ?? null,
    failureReason: row.failure_reason ?? null,
    requestedBy: row.requested_by ?? null,
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: row.reviewed_at ?? null,
    approvedBy: row.approved_by ?? null,
    approvedAt: row.approved_at ?? null,
    settledBy: row.settled_by ?? null,
    settledAt: row.settled_at ?? null,
    auditLogs,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapPlatformSettings = (row: any): PlatformFinanceSettings => ({
  defaultCommissionRateBps: Number(row?.default_commission_rate_bps ?? 1000),
  minSettlementAmount: Number(row?.min_settlement_amount ?? 500),
  maxSettlementAmount: Number(row?.max_settlement_amount ?? 500000),
  payoutModesEnabled: Array.isArray(row?.payout_modes_enabled) ? row.payout_modes_enabled : ['bank_transfer', 'upi'],
  currency: row?.currency || 'INR',
  totalCommissionEarned: Number(row?.total_commission_earned || 0),
  totalCommissionReversed: Number(row?.total_commission_reversed || 0),
  totalSubsidiesBorne: Number(row?.total_subsidies_borne || 0),
  totalAdjustments: Number(row?.total_adjustments || 0),
  totalPayoutsSettled: Number(row?.total_payouts_settled || 0),
  netPlatformEarnings: Number(row?.net_platform_earnings || 0),
  updatedAt: row?.updated_at || new Date().toISOString(),
});

export const createSupabaseFinanceRepository = (supabase: SupabaseClient): FinanceRepository => ({
  async findShopById(shopId) {
    const { data, error } = await supabase
      .from('shops')
      .select('id, name, owner_id, commission_rate_bps, category, category_id')
      .eq('id', shopId)
      .maybeSingle();
    if (error) throw new DomainError(`Failed to load shop: ${error.message}`);
    if (!data) return null;

    let resolvedRateBps = data.commission_rate_bps !== null && data.commission_rate_bps !== undefined
      ? Number(data.commission_rate_bps)
      : null;

    if (resolvedRateBps === null && (data.category_id || data.category)) {
      const catQuery = data.category_id
        ? supabase.from('categories').select('default_commission_rate_bps').eq('id', data.category_id).maybeSingle()
        : supabase.from('categories').select('default_commission_rate_bps').ilike('name', String(data.category)).maybeSingle();
      const { data: cat } = await catQuery;
      if (cat?.default_commission_rate_bps !== null && cat?.default_commission_rate_bps !== undefined) {
        resolvedRateBps = Number(cat.default_commission_rate_bps);
      }
    }

    if (resolvedRateBps === null) {
      const { data: settings } = await supabase
        .from('platform_finance_settings')
        .select('default_commission_rate_bps')
        .eq('id', 1)
        .maybeSingle();
      resolvedRateBps = Number(settings?.default_commission_rate_bps ?? 1000);
    }

    return {
      id: data.id,
      name: data.name,
      ownerId: data.owner_id,
      commissionRateBps: resolvedRateBps,
    };
  },

  async findShopsByOwnerId(ownerId) {
    const { data, error } = await supabase
      .from('shops')
      .select('id, name, owner_id, commission_rate_bps')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false });
    if (error) throw new DomainError(`Failed to load seller shops: ${error.message}`);
    return (data || []).map((s: any) => ({
      id: s.id,
      name: s.name,
      ownerId: s.owner_id,
      commissionRateBps: Number(s.commission_rate_bps ?? 1000),
    }));
  },

  async getSellerBalances(params): Promise<PaginatedResult<SellerBalance>> {
    const { page, limit, from, to } = parsePagination(params.page, params.limit);
    let req = supabase
      .from('seller_balances')
      .select(`*, shop:shops (id, name, commission_rate_bps)`, { count: 'exact' });

    if (params.sellerId) req = req.eq('seller_id', params.sellerId);
    if (params.shopId) req = req.eq('shop_id', params.shopId);
    if (params.onlyNegative) req = req.lt('available_balance', 0);

    const { data, count, error } = await req
      .order('available_balance', { ascending: false })
      .range(from, to);

    if (error) throw new DomainError(`Failed to load seller balances: ${error.message}`);

    const rows = data || [];
    const contactsMap = await fetchSellerContactsMap(
      supabase,
      rows.map((b: any) => b.seller_id),
    );

    let items: SellerBalance[] = rows.map((b: any) => {
      const shop = Array.isArray(b.shop) ? b.shop[0] : b.shop;
      const contact = contactsMap.get(b.seller_id);
      return {
        shopId: b.shop_id,
        shopName: shop?.name,
        sellerId: b.seller_id,
        sellerName: contact?.name,
        sellerEmail: contact?.email,
        commissionRateBps: shop?.commission_rate_bps !== undefined ? Number(shop.commission_rate_bps) : 1000,
        currency: b.currency || 'INR',
        pendingBalance: Number(b.pending_balance || 0),
        availableBalance: Number(b.available_balance || 0),
        lockedSettlementBalance: Number(b.locked_settlement_balance || 0),
        reservedForRefunds: Number(b.reserved_for_refunds || 0),
        totalGrossSales: Number(b.total_gross_sales || 0),
        totalCommissionCharged: Number(b.total_commission_charged || 0),
        totalRefunded: Number(b.total_refunded || 0),
        totalCommissionReversed: Number(b.total_commission_reversed || 0),
        totalSettled: Number(b.total_settled || 0),
        lastSettledAt: b.last_settled_at ?? null,
        updatedAt: b.updated_at,
      };
    });

    if (params.sellerId && !params.shopId && !params.onlyNegative) {
      const { data: ownedShops } = await supabase
        .from('shops')
        .select('id, name, owner_id, commission_rate_bps')
        .eq('owner_id', params.sellerId);
      const existingShopIds = new Set(items.map((i) => i.shopId));
      const ownerContact = contactsMap.get(params.sellerId);
      for (const s of ownedShops || []) {
        if (!existingShopIds.has(s.id)) {
          items.push({
            shopId: s.id,
            shopName: s.name,
            sellerId: s.owner_id,
            sellerName: ownerContact?.name,
            sellerEmail: ownerContact?.email,
            commissionRateBps: Number(s.commission_rate_bps ?? 1000),
            currency: 'INR',
            pendingBalance: 0,
            availableBalance: 0,
            lockedSettlementBalance: 0,
            reservedForRefunds: 0,
            totalGrossSales: 0,
            totalCommissionCharged: 0,
            totalRefunded: 0,
            totalCommissionReversed: 0,
            totalSettled: 0,
            lastSettledAt: null,
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }

    if (params.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      items = items.filter(
        (b) =>
          (b.shopName || '').toLowerCase().includes(q) ||
          (b.sellerName || '').toLowerCase().includes(q) ||
          (b.sellerEmail || '').toLowerCase().includes(q),
      );
    }

    const total = count ?? items.length;
    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getSellerLedgerEntries(params): Promise<PaginatedResult<SellerLedgerEntry>> {
    const { page, limit, from, to } = parsePagination(params.page, params.limit);
    let req = supabase
      .from('seller_ledger_entries')
      .select(`*, shop:shops (id, name)`, { count: 'exact' });

    if (params.sellerId) req = req.eq('seller_id', params.sellerId);
    if (params.shopId) req = req.eq('shop_id', params.shopId);
    if (params.entryType && params.entryType !== 'all') req = req.eq('entry_type', params.entryType);
    if (params.dateFrom) req = req.gte('created_at', params.dateFrom);
    if (params.dateTo) req = req.lte('created_at', params.dateTo);

    if (params.search?.trim()) {
      const q = params.search.trim();
      req = req.or(`notes.ilike.%${q}%,idempotency_key.ilike.%${q}%`);
    }

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw new DomainError(`Failed to load seller ledger entries: ${error.message}`);

    const items: SellerLedgerEntry[] = (data || []).map((e: any) => {
      const shop = Array.isArray(e.shop) ? e.shop[0] : e.shop;
      return {
        id: e.id,
        shopId: e.shop_id,
        shopName: shop?.name,
        sellerId: e.seller_id,
        orderId: e.order_id ?? null,
        sellerOrderId: e.seller_order_id ?? null,
        refundId: e.refund_id ?? null,
        disputeId: e.dispute_id ?? null,
        settlementId: e.settlement_id ?? null,
        entryType: e.entry_type,
        grossAmount: Number(e.gross_amount || 0),
        commissionAmount: Number(e.commission_amount || 0),
        netAmount: Number(e.net_amount || 0),
        balanceAfter: Number(e.balance_after || 0),
        currency: e.currency || 'INR',
        notes: e.notes ?? null,
        metadata: e.metadata || {},
        createdBy: e.created_by ?? null,
        createdAt: e.created_at,
      };
    });

    const total = count ?? 0;
    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async listPayoutAccounts(params): Promise<SellerPayoutAccount[]> {
    let req = supabase
      .from('seller_payout_accounts')
      .select(`*, shop:shops (id, name)`);
    if (params.sellerId) req = req.eq('seller_id', params.sellerId);
    if (params.shopId) req = req.eq('shop_id', params.shopId);

    const { data, error } = await req
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) throw new DomainError(`Failed to load payout accounts: ${error.message}`);
    return (data || []).map(mapPayoutAccount);
  },

  async findPayoutAccountById(accountId): Promise<SellerPayoutAccount | null> {
    const { data, error } = await supabase
      .from('seller_payout_accounts')
      .select(`*, shop:shops (id, name)`)
      .eq('id', accountId)
      .maybeSingle();
    if (error) throw new DomainError(`Failed to load payout account: ${error.message}`);
    return data ? mapPayoutAccount(data) : null;
  },

  async createPayoutAccount(input): Promise<SellerPayoutAccount> {
    if (input.isPrimary) {
      await supabase
        .from('seller_payout_accounts')
        .update({ is_primary: false })
        .eq('shop_id', input.shopId)
        .eq('is_primary', true);
    }

    const { data, error } = await supabase
      .from('seller_payout_accounts')
      .insert({
        shop_id: input.shopId,
        seller_id: input.sellerId,
        account_type: input.accountType,
        account_holder_name: input.accountHolderName,
        bank_name: input.bankName,
        account_number: input.accountNumber,
        ifsc_code: input.ifscCode,
        upi_id: input.upiId,
        is_primary: input.isPrimary,
      })
      .select(`*, shop:shops (id, name)`)
      .single();

    if (error) throw new DomainError(`Failed to save payout account: ${error.message}`);
    return mapPayoutAccount(data);
  },

  async setPrimaryPayoutAccount(accountId, shopId): Promise<SellerPayoutAccount> {
    await supabase
      .from('seller_payout_accounts')
      .update({ is_primary: false })
      .eq('shop_id', shopId)
      .eq('is_primary', true);

    const { data, error } = await supabase
      .from('seller_payout_accounts')
      .update({ is_primary: true })
      .eq('id', accountId)
      .eq('shop_id', shopId)
      .select(`*, shop:shops (id, name)`)
      .single();

    if (error) throw new DomainError(`Failed to set primary payout account: ${error.message}`);
    return mapPayoutAccount(data);
  },

  async deletePayoutAccount(accountId): Promise<void> {
    const { error } = await supabase
      .from('seller_payout_accounts')
      .delete()
      .eq('id', accountId);
    if (error) throw new DomainError(`Failed to delete payout account: ${error.message}`);
  },

  async verifyPayoutAccount(input): Promise<SellerPayoutAccount> {
    const { data, error } = await supabase
      .from('seller_payout_accounts')
      .update({
        verification_status: input.status,
        verified_by: input.adminId,
        verified_at: new Date().toISOString(),
        rejection_reason: input.status === 'rejected' ? (input.rejectionReason || 'Verification failed') : null,
      })
      .eq('id', input.accountId)
      .select(`*, shop:shops (id, name)`)
      .maybeSingle();

    if (error) throw new DomainError(`Failed to update payout account verification: ${error.message}`);
    if (!data) throw new NotFoundError(`Payout account ${input.accountId} not found.`);
    return mapPayoutAccount(data);
  },

  async requestSettlementAtomically(input) {
    const { data, error } = await supabase.rpc('request_seller_settlement_atomic', {
      p_shop_id: input.shopId,
      p_seller_id: input.sellerId,
      p_actor_role: input.actorRole,
      p_payout_account_id: input.payoutAccountId || null,
      p_requested_amount: input.requestedAmount ?? null,
      p_seller_notes: input.sellerNotes || null,
      p_idempotency_key: input.idempotencyKey || null,
    });
    if (error) mapPostgresRpcError(error, 'Failed to request settlement');
    return data as any;
  },

  async reviewSettlementAtomically(input) {
    const { data, error } = await supabase.rpc('review_settlement_request_atomic', {
      p_settlement_id: input.settlementId,
      p_actor_id: input.actorId,
      p_actor_role: input.actorRole,
      p_decision: input.decision,
      p_approved_amount: input.approvedAmount ?? null,
      p_admin_notes: input.adminNotes || null,
      p_reason: input.reason || null,
    });
    if (error) mapPostgresRpcError(error, 'Failed to review settlement');
    return data as any;
  },

  async completeSettlementPayoutAtomically(input) {
    const { data, error } = await supabase.rpc('complete_settlement_payout_atomic', {
      p_settlement_id: input.settlementId,
      p_admin_id: input.adminId,
      p_payout_method: input.payoutMethod || null,
      p_payout_reference: input.payoutReference,
      p_gateway: input.gateway || 'manual',
      p_payout_fee_amount: input.payoutFeeAmount ?? 0,
      p_admin_notes: input.adminNotes || null,
    });
    if (error) mapPostgresRpcError(error, 'Failed to complete settlement payout');
    return data as any;
  },

  async failSettlementPayoutAtomically(input) {
    const { data, error } = await supabase.rpc('fail_settlement_payout_atomic', {
      p_settlement_id: input.settlementId,
      p_admin_id: input.adminId,
      p_failure_reason: input.failureReason,
      p_release_funds: Boolean(input.releaseFunds),
    });
    if (error) mapPostgresRpcError(error, 'Failed to fail settlement payout');
    return data as any;
  },

  async listSettlements(params): Promise<PaginatedResult<SettlementRequest>> {
    const { page, limit, from, to } = parsePagination(params.page, params.limit);
    let req = supabase
      .from('settlement_requests')
      .select(`*, shop:shops (id, name)`, { count: 'exact' });

    if (params.sellerId) req = req.eq('seller_id', params.sellerId);
    if (params.shopId) req = req.eq('shop_id', params.shopId);
    if (params.status && params.status !== 'all') {
      const statuses = params.status.split(',').map((s) => s.trim()).filter(Boolean);
      if (statuses.length > 1) req = req.in('status', statuses);
      else if (statuses.length === 1) req = req.eq('status', statuses[0]);
    }
    if (params.dateFrom) req = req.gte('created_at', params.dateFrom);
    if (params.dateTo) req = req.lte('created_at', params.dateTo);

    if (params.search?.trim()) {
      const q = params.search.trim();
      req = req.or(`settlement_number.ilike.%${q}%,payout_reference.ilike.%${q}%`);
    }

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw new DomainError(`Failed to load settlement requests: ${error.message}`);

    const rows = data || [];
    const contactsMap = await fetchSellerContactsMap(
      supabase,
      rows.map((r: any) => r.seller_id),
    );

    const total = count ?? 0;
    return {
      items: rows.map((r: any) => mapSettlement(r, contactsMap)),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async findSettlementById(settlementId): Promise<SettlementRequest | null> {
    const { data, error } = await supabase
      .from('settlement_requests')
      .select(`*, shop:shops (id, name)`)
      .eq('id', settlementId)
      .maybeSingle();

    if (error) throw new DomainError(`Failed to load settlement: ${error.message}`);
    if (!data) return null;

    const [{ data: logs, error: logErr }, contactsMap] = await Promise.all([
      supabase
        .from('settlement_audit_logs')
        .select('*')
        .eq('settlement_id', settlementId)
        .order('created_at', { ascending: false }),
      fetchSellerContactsMap(supabase, [data.seller_id]),
    ]);

    if (logErr) throw new DomainError(`Failed to load settlement audit logs: ${logErr.message}`);

    const mappedLogs: SettlementAuditLog[] = (logs || []).map((l: any) => ({
      id: l.id,
      settlementId: l.settlement_id,
      action: l.action,
      previousStatus: l.previous_status ?? null,
      newStatus: l.new_status,
      amount: Number(l.amount || 0),
      actorId: l.actor_id ?? null,
      actorRole: l.actor_role || 'system',
      notes: l.notes ?? null,
      metadata: l.metadata || {},
      createdAt: l.created_at,
    }));

    return mapSettlement(data, contactsMap, mappedLogs);
  },

  async getPlatformFinanceSettings(): Promise<PlatformFinanceSettings> {
    const { data, error } = await supabase
      .from('platform_finance_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw new DomainError(`Failed to load platform finance settings: ${error.message}`);
    return mapPlatformSettings(data);
  },

  async updatePlatformFinanceSettings(input): Promise<PlatformFinanceSettings> {
    const patch: Record<string, unknown> = {
      updated_by: input.adminId,
      updated_at: new Date().toISOString(),
    };
    if (input.minSettlementAmount !== undefined) patch.min_settlement_amount = input.minSettlementAmount;
    if (input.maxSettlementAmount !== undefined) patch.max_settlement_amount = input.maxSettlementAmount;
    if (input.payoutModesEnabled !== undefined) patch.payout_modes_enabled = input.payoutModesEnabled;

    const { data, error } = await supabase
      .from('platform_finance_settings')
      .update(patch)
      .eq('id', 1)
      .select('*')
      .single();

    if (error) throw new DomainError(`Failed to update platform finance settings: ${error.message}`);
    return mapPlatformSettings(data);
  },

  async getPlatformLedgerEntries(params): Promise<PaginatedResult<PlatformLedgerEntry>> {
    const { page, limit, from, to } = parsePagination(params.page, params.limit);
    let req = supabase
      .from('platform_ledger_entries')
      .select(`*, shop:shops (id, name)`, { count: 'exact' });

    if (params.entryType && params.entryType !== 'all') req = req.eq('entry_type', params.entryType);
    if (params.direction) req = req.eq('direction', params.direction);
    if (params.shopId) req = req.eq('shop_id', params.shopId);
    if (params.dateFrom) req = req.gte('created_at', params.dateFrom);
    if (params.dateTo) req = req.lte('created_at', params.dateTo);

    if (params.search?.trim()) {
      const q = params.search.trim();
      req = req.or(`notes.ilike.%${q}%,idempotency_key.ilike.%${q}%`);
    }

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw new DomainError(`Failed to load platform ledger: ${error.message}`);

    const items: PlatformLedgerEntry[] = (data || []).map((e: any) => {
      const shop = Array.isArray(e.shop) ? e.shop[0] : e.shop;
      return {
        id: e.id,
        entryType: e.entry_type,
        direction: e.direction,
        orderId: e.order_id ?? null,
        sellerOrderId: e.seller_order_id ?? null,
        shopId: e.shop_id ?? null,
        shopName: shop?.name,
        sellerId: e.seller_id ?? null,
        refundId: e.refund_id ?? null,
        settlementId: e.settlement_id ?? null,
        grossOrderAmount: Number(e.gross_order_amount || 0),
        commissionRateBps: e.commission_rate_bps !== null && e.commission_rate_bps !== undefined ? Number(e.commission_rate_bps) : null,
        amount: Number(e.amount || 0),
        earningsImpact: Number(e.earnings_impact || 0),
        netEarningsAfter: Number(e.net_earnings_after || 0),
        currency: e.currency || 'INR',
        notes: e.notes ?? null,
        metadata: e.metadata || {},
        createdAt: e.created_at,
      };
    });

    const total = count ?? 0;
    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getAggregateLiabilitySummary() {
    const [{ data: balRows, error: balErr }, { data: stlRows, error: stlErr }] = await Promise.all([
      supabase
        .from('seller_balances')
        .select('pending_balance, available_balance, locked_settlement_balance, total_settled'),
      supabase
        .from('settlement_requests')
        .select('status, requested_amount, approved_amount')
        .in('status', ['requested', 'under_review', 'approved', 'processing']),
    ]);

    if (balErr) throw new DomainError(`Failed to aggregate seller liabilities: ${balErr.message}`);
    if (stlErr) throw new DomainError(`Failed to aggregate settlement queue: ${stlErr.message}`);

    let totalPendingSellerLiability = 0;
    let totalAvailableSellerLiability = 0;
    let totalLockedSettlementLiability = 0;
    let totalNegativeClawbackBalance = 0;
    let totalSellerSettled = 0;

    for (const b of balRows || []) {
      const pending = Number(b.pending_balance || 0);
      const avail = Number(b.available_balance || 0);
      const locked = Number(b.locked_settlement_balance || 0);
      const settled = Number(b.total_settled || 0);

      totalPendingSellerLiability += pending;
      if (avail >= 0) totalAvailableSellerLiability += avail;
      else totalNegativeClawbackBalance += Math.abs(avail);
      totalLockedSettlementLiability += locked;
      totalSellerSettled += settled;
    }

    let pendingSettlementRequestsCount = 0;
    let pendingSettlementRequestsAmount = 0;
    let approvedSettlementRequestsCount = 0;
    let approvedSettlementRequestsAmount = 0;

    for (const s of stlRows || []) {
      const amt = Number(s.approved_amount ?? s.requested_amount ?? 0);
      if (s.status === 'requested' || s.status === 'under_review') {
        pendingSettlementRequestsCount += 1;
        pendingSettlementRequestsAmount += amt;
      } else if (s.status === 'approved' || s.status === 'processing') {
        approvedSettlementRequestsCount += 1;
        approvedSettlementRequestsAmount += amt;
      }
    }

    return {
      totalPendingSellerLiability: roundCurrency(totalPendingSellerLiability),
      totalAvailableSellerLiability: roundCurrency(totalAvailableSellerLiability),
      totalLockedSettlementLiability: roundCurrency(totalLockedSettlementLiability),
      totalNegativeClawbackBalance: roundCurrency(totalNegativeClawbackBalance),
      totalSellerSettled: roundCurrency(totalSellerSettled),
      pendingSettlementRequestsCount,
      pendingSettlementRequestsAmount: roundCurrency(pendingSettlementRequestsAmount),
      approvedSettlementRequestsCount,
      approvedSettlementRequestsAmount: roundCurrency(approvedSettlementRequestsAmount),
    };
  },

  async adjustSellerBalanceAtomically(input) {
    const { data, error } = await supabase.rpc('admin_adjust_seller_balance_atomic', {
      p_shop_id: input.shopId,
      p_admin_id: input.adminId,
      p_entry_type: input.entryType,
      p_amount: input.amount,
      p_bucket: input.bucket,
      p_reason: input.reason,
      p_order_id: input.orderId || null,
      p_refund_id: input.refundId || null,
      p_affects_platform_earnings: Boolean(input.affectsPlatformEarnings),
      p_idempotency_key: input.idempotencyKey || null,
    });
    if (error) mapPostgresRpcError(error, 'Failed to adjust seller balance');
    return data as any;
  },

  async updateCommissionRateAtomically(input) {
    const { data, error } = await supabase.rpc('update_commission_rate_atomic', {
      p_admin_id: input.adminId,
      p_shop_id: input.shopId || null,
      p_new_rate_bps: input.newRateBps,
      p_reason: input.reason,
    });
    if (error) mapPostgresRpcError(error, 'Failed to update commission rate');
    return data as any;
  },

  async listCommissionAuditLogs(params): Promise<PaginatedResult<CommissionRateAuditLog>> {
    const { page, limit, from, to } = parsePagination(params.page, params.limit);
    let req = supabase
      .from('commission_rate_audit_logs')
      .select(`*, shop:shops (id, name)`, { count: 'exact' });
    if (params.shopId) req = req.eq('shop_id', params.shopId);

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw new DomainError(`Failed to load commission audit logs: ${error.message}`);

    const items: CommissionRateAuditLog[] = (data || []).map((r: any) => {
      const shop = Array.isArray(r.shop) ? r.shop[0] : r.shop;
      return {
        id: r.id,
        shopId: r.shop_id ?? null,
        shopName: shop?.name,
        scope: r.scope,
        previousRateBps: Number(r.previous_rate_bps),
        newRateBps: Number(r.new_rate_bps),
        reason: r.reason,
        changedBy: r.changed_by ?? null,
        createdAt: r.created_at,
      };
    });

    const total = count ?? 0;
    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getCommissionReport(params) {
    let shopsReq = supabase.from('shops').select('id, name, owner_id, commission_rate_bps');
    if (params.sellerId) shopsReq = shopsReq.eq('owner_id', params.sellerId);
    if (params.shopId) shopsReq = shopsReq.eq('id', params.shopId);
    const { data: shops, error: shopErr } = await shopsReq;
    if (shopErr) throw new DomainError(`Failed to load shops for commission report: ${shopErr.message}`);

    let ledReq = supabase
      .from('seller_ledger_entries')
      .select('shop_id, seller_id, seller_order_id, entry_type, gross_amount, commission_amount, net_amount, created_at')
      .in('entry_type', ['order_credit', 'refund_debit', 'commission_reversal_credit', 'refund_adjustment']);
    if (params.sellerId) ledReq = ledReq.eq('seller_id', params.sellerId);
    if (params.shopId) ledReq = ledReq.eq('shop_id', params.shopId);
    if (params.dateFrom) ledReq = ledReq.gte('created_at', params.dateFrom);
    if (params.dateTo) ledReq = ledReq.lte('created_at', params.dateTo);

    const { data: ledgerRows, error: ledErr } = await ledReq;
    if (ledErr) throw new DomainError(`Failed to query ledger for commission report: ${ledErr.message}`);

    let platReq = supabase
      .from('platform_ledger_entries')
      .select('shop_id, amount, entry_type, created_at')
      .eq('entry_type', 'subsidy_expense');
    if (params.sellerId) platReq = platReq.eq('seller_id', params.sellerId);
    if (params.shopId) platReq = platReq.eq('shop_id', params.shopId);
    if (params.dateFrom) platReq = platReq.gte('created_at', params.dateFrom);
    if (params.dateTo) platReq = platReq.lte('created_at', params.dateTo);

    const { data: subsidyRows, error: subErr } = await platReq;
    if (subErr) throw new DomainError(`Failed to query subsidies for commission report: ${subErr.message}`);

    const map = new Map<string, CommissionReportRow>();
    for (const s of shops || []) {
      map.set(s.id, {
        shopId: s.id,
        shopName: s.name,
        sellerId: s.owner_id,
        currentRateBps: Number(s.commission_rate_bps ?? 1000),
        ordersCount: 0,
        grossSales: 0,
        platformSubsidies: 0,
        grossCommission: 0,
        refundedAmount: 0,
        commissionReversed: 0,
        netCommissionEarned: 0,
        netSellerEarnings: 0,
      });
    }

    for (const e of ledgerRows || []) {
      let row = map.get(e.shop_id);
      if (!row) {
        row = {
          shopId: e.shop_id,
          shopName: 'Unknown Shop',
          sellerId: e.seller_id,
          currentRateBps: 1000,
          ordersCount: 0,
          grossSales: 0,
          platformSubsidies: 0,
          grossCommission: 0,
          refundedAmount: 0,
          commissionReversed: 0,
          netCommissionEarned: 0,
          netSellerEarnings: 0,
        };
        map.set(e.shop_id, row);
      }

      if (e.entry_type === 'order_credit') {
        row.ordersCount += 1;
        row.grossSales = roundCurrency(row.grossSales + Number(e.gross_amount || 0));
        row.grossCommission = roundCurrency(row.grossCommission + Number(e.commission_amount || 0));
        row.netSellerEarnings = roundCurrency(row.netSellerEarnings + Number(e.net_amount || 0));
      } else if (e.entry_type === 'refund_debit') {
        row.refundedAmount = roundCurrency(row.refundedAmount + Math.abs(Number(e.gross_amount || 0)));
        row.netSellerEarnings = roundCurrency(row.netSellerEarnings + Number(e.net_amount || 0));
      } else if (e.entry_type === 'commission_reversal_credit') {
        row.commissionReversed = roundCurrency(row.commissionReversed + Math.abs(Number(e.commission_amount || 0)));
      } else if (e.entry_type === 'refund_adjustment') {
        row.netSellerEarnings = roundCurrency(row.netSellerEarnings + Number(e.net_amount || 0));
        if (Number(e.net_amount || 0) < 0) {
          row.refundedAmount = roundCurrency(row.refundedAmount + Math.abs(Number(e.net_amount || 0)));
        }
      }
    }

    for (const sub of subsidyRows || []) {
      if (!sub.shop_id) continue;
      const row = map.get(sub.shop_id);
      if (row) {
        row.platformSubsidies = roundCurrency(row.platformSubsidies + Math.abs(Number(sub.amount || 0)));
      }
    }

    const rows: CommissionReportRow[] = [];
    const totals = {
      ordersCount: 0,
      grossSales: 0,
      platformSubsidies: 0,
      grossCommission: 0,
      refundedAmount: 0,
      commissionReversed: 0,
      netCommissionEarned: 0,
      netSellerEarnings: 0,
    };

    for (const r of map.values()) {
      r.netCommissionEarned = roundCurrency(Math.max(0, r.grossCommission - r.commissionReversed));
      rows.push(r);
      totals.ordersCount += r.ordersCount;
      totals.grossSales = roundCurrency(totals.grossSales + r.grossSales);
      totals.platformSubsidies = roundCurrency(totals.platformSubsidies + r.platformSubsidies);
      totals.grossCommission = roundCurrency(totals.grossCommission + r.grossCommission);
      totals.refundedAmount = roundCurrency(totals.refundedAmount + r.refundedAmount);
      totals.commissionReversed = roundCurrency(totals.commissionReversed + r.commissionReversed);
      totals.netCommissionEarned = roundCurrency(totals.netCommissionEarned + r.netCommissionEarned);
      totals.netSellerEarnings = roundCurrency(totals.netSellerEarnings + r.netSellerEarnings);
    }

    rows.sort((a, b) => b.grossSales - a.grossSales);
    return { rows, totals };
  },

  async getFinancialTransactionHistory(params): Promise<PaginatedResult<FinancialTransactionRow>> {
    const { page, limit, from, to } = parsePagination(params.page, params.limit);
    const source = params.source || 'all';
    const searchQ = params.search?.trim().toLowerCase() || '';

    const fetchLimit = source === 'all' ? Math.min(200, page * limit + 30) : limit;
    const rows: FinancialTransactionRow[] = [];
    let exactTotal: number | null = null;

    if (source === 'payment' || source === 'all') {
      let q = supabase
        .from('transactions')
        .select('id, payment_id, currency, gateway, gateway_transaction_id, type, status, amount, notes, created_at, payment:payments(order_id, order:orders(order_number))', {
          count: source === 'payment' ? 'exact' : undefined,
        });
      if (params.dateFrom) q = q.gte('created_at', params.dateFrom);
      if (params.dateTo) q = q.lte('created_at', params.dateTo);
      q = q.order('created_at', { ascending: false });
      const res = source === 'payment' ? await q.range(from, to) : await q.limit(fetchLimit);
      if (res.error) throw new DomainError(`Failed to load payment transactions: ${res.error.message}`);
      if (source === 'payment') exactTotal = res.count ?? 0;

      for (const t of res.data || []) {
        const pay = Array.isArray(t.payment) ? t.payment[0] : t.payment;
        const ord = pay?.order ? (Array.isArray(pay.order) ? pay.order[0] : pay.order) : null;
        rows.push({
          id: `pay:${t.id}`,
          source: 'payment',
          referenceNumber: t.gateway_transaction_id || ord?.order_number || t.id.slice(0, 8),
          eventType: `${t.gateway || 'razorpay'} ${t.type}`,
          direction: t.type === 'refund' ? 'outflow' : 'inflow',
          amount: Number(t.amount || 0),
          currency: t.currency || 'INR',
          status: t.status,
          shopId: null,
          orderId: pay?.order_id ?? null,
          notes: t.notes ?? null,
          createdAt: t.created_at,
        });
      }
    }

    if (source === 'refund' || source === 'all') {
      let q = supabase
        .from('refunds')
        .select('id, refund_number, order_id, shop_id, refund_type, refund_channel, status, approved_amount, currency, reason, created_at, shop:shops(name)', {
          count: source === 'refund' ? 'exact' : undefined,
        });
      if (params.shopId) q = q.eq('shop_id', params.shopId);
      if (params.dateFrom) q = q.gte('created_at', params.dateFrom);
      if (params.dateTo) q = q.lte('created_at', params.dateTo);
      q = q.order('created_at', { ascending: false });
      const res = source === 'refund' ? await q.range(from, to) : await q.limit(fetchLimit);
      if (res.error) throw new DomainError(`Failed to load refund transactions: ${res.error.message}`);
      if (source === 'refund') exactTotal = res.count ?? 0;

      for (const r of res.data || []) {
        const shop = Array.isArray(r.shop) ? r.shop[0] : r.shop;
        rows.push({
          id: `rfd:${r.id}`,
          source: 'refund',
          referenceNumber: r.refund_number,
          eventType: r.refund_type,
          direction: 'outflow',
          amount: Number(r.approved_amount || 0),
          currency: r.currency || 'INR',
          status: r.status,
          shopId: r.shop_id ?? null,
          shopName: shop?.name,
          orderId: r.order_id,
          notes: r.reason ?? null,
          createdAt: r.created_at,
        });
      }
    }

    if (source === 'settlement' || source === 'all') {
      let q = supabase
        .from('settlement_requests')
        .select('id, settlement_number, shop_id, payout_method, status, requested_amount, approved_amount, currency, payout_reference, created_at, shop:shops(name)', {
          count: source === 'settlement' ? 'exact' : undefined,
        });
      if (params.shopId) q = q.eq('shop_id', params.shopId);
      if (params.dateFrom) q = q.gte('created_at', params.dateFrom);
      if (params.dateTo) q = q.lte('created_at', params.dateTo);
      q = q.order('created_at', { ascending: false });
      const res = source === 'settlement' ? await q.range(from, to) : await q.limit(fetchLimit);
      if (res.error) throw new DomainError(`Failed to load settlement transactions: ${res.error.message}`);
      if (source === 'settlement') exactTotal = res.count ?? 0;

      for (const s of res.data || []) {
        const shop = Array.isArray(s.shop) ? s.shop[0] : s.shop;
        rows.push({
          id: `stl:${s.id}`,
          source: 'settlement',
          referenceNumber: s.payout_reference ? `${s.settlement_number} (${s.payout_reference})` : s.settlement_number,
          eventType: `seller_payout_${s.payout_method}`,
          direction: 'outflow',
          amount: Number(s.approved_amount ?? s.requested_amount ?? 0),
          currency: s.currency || 'INR',
          status: s.status,
          shopId: s.shop_id,
          shopName: shop?.name,
          orderId: null,
          notes: s.payout_reference ? `UTR: ${s.payout_reference}` : 'Seller settlement request',
          createdAt: s.created_at,
        });
      }
    }

    if (source === 'platform_ledger' || source === 'all') {
      let q = supabase
        .from('platform_ledger_entries')
        .select('id, entry_type, direction, order_id, shop_id, amount, currency, notes, created_at, shop:shops(name)', {
          count: source === 'platform_ledger' ? 'exact' : undefined,
        });
      if (params.shopId) q = q.eq('shop_id', params.shopId);
      if (params.dateFrom) q = q.gte('created_at', params.dateFrom);
      if (params.dateTo) q = q.lte('created_at', params.dateTo);
      q = q.order('created_at', { ascending: false });
      const res = source === 'platform_ledger' ? await q.range(from, to) : await q.limit(fetchLimit);
      if (res.error) throw new DomainError(`Failed to load platform ledger transactions: ${res.error.message}`);
      if (source === 'platform_ledger') exactTotal = res.count ?? 0;

      for (const p of res.data || []) {
        const shop = Array.isArray(p.shop) ? p.shop[0] : p.shop;
        rows.push({
          id: `plat:${p.id}`,
          source: 'platform_ledger',
          referenceNumber: p.id.slice(0, 8).toUpperCase(),
          eventType: p.entry_type,
          direction: p.direction === 'credit' ? 'inflow' : 'outflow',
          amount: Math.abs(Number(p.amount || 0)),
          currency: p.currency || 'INR',
          status: 'recorded',
          shopId: p.shop_id ?? null,
          shopName: shop?.name,
          orderId: p.order_id ?? null,
          notes: p.notes ?? null,
          createdAt: p.created_at,
        });
      }
    }

    if (source === 'seller_ledger') {
      let q = supabase
        .from('seller_ledger_entries')
        .select('id, entry_type, order_id, shop_id, net_amount, currency, notes, created_at, shop:shops(name)', {
          count: 'exact',
        });
      if (params.shopId) q = q.eq('shop_id', params.shopId);
      if (params.dateFrom) q = q.gte('created_at', params.dateFrom);
      if (params.dateTo) q = q.lte('created_at', params.dateTo);
      const res = await q.order('created_at', { ascending: false }).range(from, to);
      if (res.error) throw new DomainError(`Failed to load seller ledger transactions: ${res.error.message}`);
      exactTotal = res.count ?? 0;

      for (const l of res.data || []) {
        const shop = Array.isArray(l.shop) ? l.shop[0] : l.shop;
        const net = Number(l.net_amount || 0);
        rows.push({
          id: `sl:${l.id}`,
          source: 'seller_ledger',
          referenceNumber: l.id.slice(0, 8).toUpperCase(),
          eventType: l.entry_type,
          direction: net > 0 ? 'inflow' : net < 0 ? 'outflow' : 'internal',
          amount: Math.abs(net),
          currency: l.currency || 'INR',
          status: 'recorded',
          shopId: l.shop_id,
          shopName: shop?.name,
          orderId: l.order_id ?? null,
          notes: l.notes ?? null,
          createdAt: l.created_at,
        });
      }
    }

    let filtered = rows;
    if (searchQ) {
      filtered = rows.filter(
        (r) =>
          r.referenceNumber.toLowerCase().includes(searchQ) ||
          r.eventType.toLowerCase().includes(searchQ) ||
          (r.shopName || '').toLowerCase().includes(searchQ) ||
          (r.notes || '').toLowerCase().includes(searchQ),
      );
    }

    filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    if (source !== 'all' && exactTotal !== null) {
      return {
        items: filtered,
        total: searchQ ? filtered.length : exactTotal,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil((searchQ ? filtered.length : exactTotal) / limit)),
      };
    }

    const total = filtered.length;
    return {
      items: filtered.slice(from, to + 1),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },
});
