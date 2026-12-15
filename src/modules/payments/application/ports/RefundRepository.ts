export type RefundStatus =
  | 'pending'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'exception'
  | 'cancelled';

export type RefundType =
  | 'cancellation_full'
  | 'cancellation_partial'
  | 'return_full'
  | 'return_partial'
  | 'dispute_resolution'
  | 'admin_exception'
  | 'timeout_auto';

export type RefundChannel =
  | 'razorpay_original'
  | 'cod_bank_payout'
  | 'manual_upi_bank'
  | 'store_credit';

export interface RefundItemDTO {
  id: string;
  orderItemId: string;
  quantity: number;
  amount: number;
  restockApplied: boolean;
}

export interface RefundDTO {
  id: string;
  refundNumber: string;
  orderId: string;
  orderNumber?: string;
  sellerOrderId: string | null;
  sellerOrderNumber?: string | null;
  paymentId: string | null;
  transactionId: string | null;
  returnRequestId: string | null;
  returnNumber?: string | null;
  disputeId: string | null;
  disputeNumber?: string | null;
  customerId: string;
  customerName?: string;
  shopId: string | null;
  shopName?: string | null;
  sellerId: string | null;
  refundType: RefundType;
  refundChannel: RefundChannel;
  status: RefundStatus;
  requestedAmount: number;
  approvedAmount: number;
  shippingRefundAmount: number;
  commissionReversedAmount: number;
  sellerDebitAmount: number;
  currency: string;
  gateway: string;
  gatewayRefundId: string | null;
  manualPayoutReference: string | null;
  payoutDestination?: Record<string, unknown>;
  reason: string;
  failureCode: string | null;
  failureMessage: string | null;
  retryCount: number;
  restockApplied: boolean;
  idempotencyKey: string;
  requestedBy: string | null;
  approvedBy: string | null;
  processedBy: string | null;
  processedAt: string | null;
  items: RefundItemDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface RefundAuditLogDTO {
  id: string;
  refundId: string;
  refundNumber?: string;
  orderId: string;
  orderNumber?: string;
  action: string;
  previousStatus: string | null;
  newStatus: string;
  amount: number;
  actorId: string | null;
  actorRole: string;
  notes: string | null;
  createdAt: string;
}

export interface SellerBalanceDTO {
  shopId: string;
  shopName?: string;
  sellerId: string;
  currency: string;
  pendingBalance: number;
  availableBalance: number;
  reservedForRefunds: number;
  totalGrossSales: number;
  totalCommissionCharged: number;
  totalRefunded: number;
  totalCommissionReversed: number;
  totalSettled: number;
  updatedAt: string;
}

export interface SellerLedgerEntryDTO {
  id: string;
  shopId: string;
  sellerId: string;
  orderId: string | null;
  sellerOrderId: string | null;
  refundId: string | null;
  disputeId: string | null;
  entryType: string;
  grossAmount: number;
  commissionAmount: number;
  netAmount: number;
  balanceAfter: number;
  currency: string;
  notes: string | null;
  createdAt: string;
}

export interface ReserveRefundAtomicParams {
  orderId: string;
  sellerOrderId?: string;
  returnRequestId?: string;
  disputeId?: string;
  items?: Array<{ orderItemId: string; quantity: number }>;
  refundAmount?: number;
  shippingRefundAmount?: number;
  refundType?: RefundType;
  refundChannel?: RefundChannel;
  reason: string;
  payoutDestination?: Record<string, unknown>;
  actorId: string;
  actorRole: string;
  idempotencyKey?: string;
}

export interface ReserveRefundAtomicResult {
  success: boolean;
  isIdempotentReplay: boolean;
  refundId: string;
  refundNumber: string;
  status: RefundStatus;
  approvedAmount: number;
  commissionReversedAmount?: number;
  sellerDebitAmount?: number;
  currency: string;
  refundChannel: RefundChannel;
  isOnlinePaid: boolean;
  gatewayPaymentId: string | null;
  gatewayRefundId?: string | null;
  remainingRefundableAfter?: number;
}

export interface FinalizeRefundAtomicParams {
  refundId: string;
  gatewayRefundId?: string | null;
  manualPayoutReference?: string | null;
  refundStatus?: 'succeeded' | 'pending';
  restock: boolean;
  movementType?: 'refund_restock' | 'return_restock';
  actorId?: string | null;
  actorRole?: string;
  notes?: string;
  gatewayResponse?: Record<string, unknown>;
}

export interface FinalizeRefundAtomicResult {
  success: boolean;
  isIdempotentReplay: boolean;
  refundId: string;
  refundNumber: string;
  status: string;
  transactionId: string | null;
  paymentStatus: string;
  orderStatus: string;
  refundedUnits: number;
  restockedUnits: number;
  commissionReversedAmount?: number;
  sellerDebitAmount?: number;
}

export interface ListRefundsQuery {
  customerId?: string;
  sellerId?: string;
  orderId?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedRefundsDTO {
  refunds: RefundDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface RefundRepository {
  reserveRefundAtomically(params: ReserveRefundAtomicParams): Promise<ReserveRefundAtomicResult>;
  finalizeRefundAtomically(params: FinalizeRefundAtomicParams): Promise<FinalizeRefundAtomicResult>;
  markRefundExceptionAtomically(params: {
    refundId: string;
    failureCode?: string;
    failureMessage?: string;
    actorId?: string | null;
    actorRole?: string;
  }): Promise<Record<string, unknown>>;
  recordSellerOrderSaleAtomically(params: {
    sellerOrderId: string;
    markAvailable?: boolean;
    actorId?: string | null;
  }): Promise<Record<string, unknown>>;
  findRefundById(refundId: string): Promise<RefundDTO | null>;
  findRefundByGatewayRefundId(gatewayRefundId: string): Promise<RefundDTO | null>;
  findRefundByReturnRequestId?(returnRequestId: string): Promise<RefundDTO | null>;
  listRefunds(query: ListRefundsQuery): Promise<PaginatedRefundsDTO>;
  listAuditLogs(query: {
    refundId?: string;
    orderId?: string;
    page?: number;
    limit?: number;
  }): Promise<{ logs: RefundAuditLogDTO[]; total: number; page: number; limit: number; totalPages: number }>;
  getSellerBalancesAndLedger(params: {
    sellerId?: string;
    shopId?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    balances: SellerBalanceDTO[];
    ledger: SellerLedgerEntryDTO[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>;
}
