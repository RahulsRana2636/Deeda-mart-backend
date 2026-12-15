import type {
  CommissionRateAuditLog,
  CommissionReportRow,
  FinancialTransactionRow,
  PayoutAccountType,
  PayoutAccountVerificationStatus,
  PayoutMethod,
  PlatformFinanceSettings,
  PlatformLedgerEntry,
  SellerBalance,
  SellerLedgerEntry,
  SellerPayoutAccount,
  SettlementRequest,
} from '../../domain/entities/FinanceEntities.js';

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface FinanceRepository {
  // Shop ownership helper
  findShopById(shopId: string): Promise<{ id: string; name: string; ownerId: string; commissionRateBps: number } | null>;
  findShopsByOwnerId(ownerId: string): Promise<Array<{ id: string; name: string; ownerId: string; commissionRateBps: number }>>;

  // Seller balances & ledger
  getSellerBalances(params: {
    sellerId?: string;
    shopId?: string;
    search?: string;
    onlyNegative?: boolean;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<SellerBalance>>;

  getSellerLedgerEntries(params: {
    sellerId?: string;
    shopId?: string;
    entryType?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<SellerLedgerEntry>>;

  // Payout accounts
  listPayoutAccounts(params: { sellerId?: string; shopId?: string }): Promise<SellerPayoutAccount[]>;
  findPayoutAccountById(accountId: string): Promise<SellerPayoutAccount | null>;
  createPayoutAccount(input: {
    shopId: string;
    sellerId: string;
    accountType: PayoutAccountType;
    accountHolderName: string;
    bankName: string | null;
    accountNumber: string | null;
    ifscCode: string | null;
    upiId: string | null;
    isPrimary: boolean;
  }): Promise<SellerPayoutAccount>;
  setPrimaryPayoutAccount(accountId: string, shopId: string): Promise<SellerPayoutAccount>;
  deletePayoutAccount(accountId: string): Promise<void>;
  verifyPayoutAccount(input: {
    accountId: string;
    adminId: string;
    status: PayoutAccountVerificationStatus;
    rejectionReason?: string | null;
  }): Promise<SellerPayoutAccount>;

  // Settlements
  requestSettlementAtomically(input: {
    shopId: string;
    sellerId: string;
    actorRole: string;
    payoutAccountId?: string;
    requestedAmount?: number;
    sellerNotes?: string;
    idempotencyKey?: string;
  }): Promise<{
    isIdempotentReplay: boolean;
    settlementId: string;
    settlementNumber: string;
    shopId: string;
    shopName?: string;
    sellerId: string;
    status: string;
    requestedAmount: number;
    currency: string;
  }>;

  reviewSettlementAtomically(input: {
    settlementId: string;
    actorId: string;
    actorRole: string;
    decision: 'under_review' | 'approved' | 'rejected' | 'cancelled';
    approvedAmount?: number;
    adminNotes?: string;
    reason?: string;
  }): Promise<{
    settlementId: string;
    settlementNumber: string;
    shopId: string;
    shopName?: string;
    sellerId: string;
    previousStatus: string;
    status: string;
    approvedAmount: number;
    currency: string;
  }>;

  completeSettlementPayoutAtomically(input: {
    settlementId: string;
    adminId: string;
    payoutMethod?: PayoutMethod;
    payoutReference: string;
    gateway?: string;
    payoutFeeAmount?: number;
    adminNotes?: string;
  }): Promise<{
    isIdempotentReplay: boolean;
    settlementId: string;
    settlementNumber: string;
    shopId: string;
    shopName?: string;
    sellerId: string;
    status: string;
    amount: number;
    netPayoutAmount?: number;
    currency: string;
    referenceNumber: string;
    settledAt: string;
  }>;

  failSettlementPayoutAtomically(input: {
    settlementId: string;
    adminId: string;
    failureReason: string;
    releaseFunds?: boolean;
  }): Promise<{
    settlementId: string;
    settlementNumber: string;
    shopId: string;
    shopName?: string;
    sellerId: string;
    status: string;
    releasedToAvailable: boolean;
  }>;

  listSettlements(params: {
    sellerId?: string;
    shopId?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<SettlementRequest>>;

  findSettlementById(settlementId: string): Promise<SettlementRequest | null>;

  // Platform settings, earnings, adjustments & commission
  getPlatformFinanceSettings(): Promise<PlatformFinanceSettings>;
  updatePlatformFinanceSettings(input: {
    adminId: string;
    minSettlementAmount?: number;
    maxSettlementAmount?: number;
    payoutModesEnabled?: PayoutMethod[];
  }): Promise<PlatformFinanceSettings>;

  getPlatformLedgerEntries(params: {
    entryType?: string;
    direction?: 'credit' | 'debit';
    shopId?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<PlatformLedgerEntry>>;

  getAggregateLiabilitySummary(): Promise<{
    totalPendingSellerLiability: number;
    totalAvailableSellerLiability: number;
    totalLockedSettlementLiability: number;
    totalNegativeClawbackBalance: number;
    totalSellerSettled: number;
    pendingSettlementRequestsCount: number;
    pendingSettlementRequestsAmount: number;
    approvedSettlementRequestsCount: number;
    approvedSettlementRequestsAmount: number;
  }>;

  adjustSellerBalanceAtomically(input: {
    shopId: string;
    adminId: string;
    entryType: 'manual_adjustment' | 'refund_adjustment';
    amount: number;
    bucket: 'available' | 'pending';
    reason: string;
    orderId?: string;
    refundId?: string;
    affectsPlatformEarnings?: boolean;
    idempotencyKey?: string;
  }): Promise<{
    isIdempotentReplay: boolean;
    entryId: string;
    shopId: string;
    availableBalance?: number;
    pendingBalance?: number;
  }>;

  updateCommissionRateAtomically(input: {
    adminId: string;
    shopId?: string | null;
    newRateBps: number;
    reason: string;
  }): Promise<{
    scope: 'global_default' | 'shop_override';
    shopId: string | null;
    previousRateBps: number;
    newRateBps: number;
  }>;

  listCommissionAuditLogs(params: {
    shopId?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<CommissionRateAuditLog>>;

  getCommissionReport(params: {
    sellerId?: string;
    shopId?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<{
    rows: CommissionReportRow[];
    totals: {
      ordersCount: number;
      grossSales: number;
      platformSubsidies: number;
      grossCommission: number;
      refundedAmount: number;
      commissionReversed: number;
      netCommissionEarned: number;
      netSellerEarnings: number;
    };
  }>;

  getFinancialTransactionHistory(params: {
    source?: 'all' | 'payment' | 'refund' | 'settlement' | 'seller_ledger' | 'platform_ledger';
    shopId?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<FinancialTransactionRow>>;
}
