import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type SellerLedgerEntryType =
  | 'order_credit'
  | 'commission_debit'
  | 'refund_debit'
  | 'commission_reversal_credit'
  | 'replacement_cost_debit'
  | 'dispute_hold'
  | 'dispute_release'
  | 'manual_adjustment'
  | 'refund_adjustment'
  | 'settlement_hold'
  | 'settlement_release'
  | 'payout_debit';

export type PlatformLedgerEntryType =
  | 'commission_earned'
  | 'commission_reversed'
  | 'subsidy_expense'
  | 'subsidy_reversed'
  | 'seller_payout_settled'
  | 'manual_adjustment'
  | 'refund_adjustment';

export type SettlementStatus =
  | 'requested'
  | 'under_review'
  | 'approved'
  | 'processing'
  | 'completed'
  | 'rejected'
  | 'cancelled'
  | 'failed';

export type PayoutAccountType = 'bank_account' | 'upi';
export type PayoutAccountVerificationStatus = 'pending' | 'verified' | 'rejected';
export type PayoutMethod = 'bank_transfer' | 'upi' | 'razorpayx';

export interface SellerBalance {
  shopId: string;
  shopName?: string;
  sellerId: string;
  sellerName?: string;
  sellerEmail?: string;
  commissionRateBps?: number;
  currency: string;
  pendingBalance: number;
  availableBalance: number;
  lockedSettlementBalance: number;
  reservedForRefunds: number;
  totalGrossSales: number;
  totalCommissionCharged: number;
  totalRefunded: number;
  totalCommissionReversed: number;
  totalSettled: number;
  lastSettledAt: string | null;
  updatedAt: string;
}

export interface SellerLedgerEntry {
  id: string;
  shopId: string;
  shopName?: string;
  sellerId: string;
  orderId: string | null;
  sellerOrderId: string | null;
  refundId: string | null;
  disputeId: string | null;
  settlementId: string | null;
  entryType: SellerLedgerEntryType | string;
  grossAmount: number;
  commissionAmount: number;
  netAmount: number;
  balanceAfter: number;
  currency: string;
  notes: string | null;
  metadata?: Record<string, unknown>;
  createdBy?: string | null;
  createdAt: string;
}

export interface PlatformFinanceSettings {
  defaultCommissionRateBps: number;
  minSettlementAmount: number;
  maxSettlementAmount: number;
  payoutModesEnabled: PayoutMethod[];
  currency: string;
  totalCommissionEarned: number;
  totalCommissionReversed: number;
  totalSubsidiesBorne: number;
  totalAdjustments: number;
  totalPayoutsSettled: number;
  netPlatformEarnings: number;
  updatedAt: string;
}

export interface PlatformLedgerEntry {
  id: string;
  entryType: PlatformLedgerEntryType | string;
  direction: 'credit' | 'debit';
  orderId: string | null;
  sellerOrderId: string | null;
  shopId: string | null;
  shopName?: string;
  sellerId: string | null;
  refundId: string | null;
  settlementId: string | null;
  grossOrderAmount: number;
  commissionRateBps: number | null;
  amount: number;
  earningsImpact: number;
  netEarningsAfter: number;
  currency: string;
  notes: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface SellerPayoutAccount {
  id: string;
  shopId: string;
  shopName?: string;
  sellerId: string;
  accountType: PayoutAccountType;
  accountHolderName: string;
  bankName: string | null;
  accountNumberMasked: string | null;
  ifscCode: string | null;
  upiId: string | null;
  isPrimary: boolean;
  verificationStatus: PayoutAccountVerificationStatus;
  rejectionReason: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SettlementAuditLog {
  id: string;
  settlementId: string;
  action: string;
  previousStatus: string | null;
  newStatus: string;
  amount: number;
  actorId: string | null;
  actorRole: string;
  notes: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface SettlementRequest {
  id: string;
  settlementNumber: string;
  shopId: string;
  shopName?: string;
  sellerId: string;
  sellerName?: string;
  sellerEmail?: string;
  payoutAccountId: string | null;
  payoutDestinationSnapshot: Record<string, unknown>;
  payoutMethod: PayoutMethod;
  requestedAmount: number;
  approvedAmount: number | null;
  payoutFeeAmount: number;
  netPayoutAmount: number;
  currency: string;
  status: SettlementStatus;
  gateway: string;
  payoutReference: string | null;
  sellerNotes: string | null;
  adminNotes: string | null;
  rejectionReason: string | null;
  failureReason: string | null;
  requestedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  settledBy: string | null;
  settledAt: string | null;
  auditLogs?: SettlementAuditLog[];
  createdAt: string;
  updatedAt: string;
}

export interface CommissionRateAuditLog {
  id: string;
  shopId: string | null;
  shopName?: string;
  scope: 'global_default' | 'shop_override';
  previousRateBps: number;
  newRateBps: number;
  reason: string;
  changedBy: string | null;
  createdAt: string;
}

export interface CommissionReportRow {
  shopId: string;
  shopName: string;
  sellerId: string;
  currentRateBps: number;
  ordersCount: number;
  grossSales: number;
  platformSubsidies: number;
  grossCommission: number;
  refundedAmount: number;
  commissionReversed: number;
  netCommissionEarned: number;
  netSellerEarnings: number;
}

export interface FinancialTransactionRow {
  id: string;
  source: 'payment' | 'refund' | 'settlement' | 'seller_ledger' | 'platform_ledger';
  referenceNumber: string;
  eventType: string;
  direction: 'inflow' | 'outflow' | 'internal';
  amount: number;
  currency: string;
  status: string;
  shopId: string | null;
  shopName?: string;
  orderId: string | null;
  notes: string | null;
  createdAt: string;
}

export const roundCurrency = (value: number): number =>
  Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

export const computeNetPlatformEarnings = (input: {
  grossCommission: number;
  commissionReversed: number;
  subsidiesBorne: number;
  adjustments?: number;
}): number =>
  roundCurrency(
    Number(input.grossCommission || 0) -
      Number(input.commissionReversed || 0) -
      Number(input.subsidiesBorne || 0) +
      Number(input.adjustments || 0),
  );

export const validateCommissionRateBps = (rateBps: number): number => {
  const num = Number(rateBps);
  if (!Number.isInteger(num) || num < 0 || num > 10000) {
    throw new ValidationError('Commission rate must be an integer between 0 and 10000 basis points (0% to 100%).');
  }
  return num;
};

export const maskAccountNumber = (accountNumber?: string | null): string | null => {
  if (!accountNumber) return null;
  const trimmed = accountNumber.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return trimmed;
  return `${'*'.repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
};

export const validateIfscCode = (ifsc?: string | null): string => {
  const normalized = String(ifsc || '').trim().toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(normalized)) {
    throw new ValidationError('Invalid IFSC code format (expected 11 characters, e.g. HDFC0001234).');
  }
  return normalized;
};

export const validateUpiId = (upiId?: string | null): string => {
  const normalized = String(upiId || '').trim().toLowerCase();
  if (!/^[a-z0-9.\-_]{2,256}@[a-z]{2,64}$/.test(normalized)) {
    throw new ValidationError('Invalid UPI ID format (e.g. merchant@okaxis).');
  }
  return normalized;
};

export const validatePayoutAccountInput = (input: {
  shopId: string;
  accountType: PayoutAccountType;
  accountHolderName: string;
  bankName?: string;
  accountNumber?: string;
  ifscCode?: string;
  upiId?: string;
}): {
  shopId: string;
  accountType: PayoutAccountType;
  accountHolderName: string;
  bankName: string | null;
  accountNumber: string | null;
  ifscCode: string | null;
  upiId: string | null;
} => {
  if (!input.shopId?.trim()) {
    throw new ValidationError('shopId is required.');
  }
  const holder = String(input.accountHolderName || '').trim();
  if (holder.length < 2) {
    throw new ValidationError('Account holder name must be at least 2 characters.');
  }
  if (input.accountType === 'bank_account') {
    const bankName = String(input.bankName || '').trim();
    const accountNumber = String(input.accountNumber || '').replace(/\s+/g, '');
    if (bankName.length < 2) {
      throw new ValidationError('Bank name is required for bank accounts.');
    }
    if (!/^[0-9]{9,18}$/.test(accountNumber)) {
      throw new ValidationError('Bank account number must be 9 to 18 digits.');
    }
    const ifscCode = validateIfscCode(input.ifscCode);
    return {
      shopId: input.shopId.trim(),
      accountType: 'bank_account',
      accountHolderName: holder,
      bankName,
      accountNumber,
      ifscCode,
      upiId: null,
    };
  }

  if (input.accountType === 'upi') {
    const upiId = validateUpiId(input.upiId);
    return {
      shopId: input.shopId.trim(),
      accountType: 'upi',
      accountHolderName: holder,
      bankName: null,
      accountNumber: null,
      ifscCode: null,
      upiId,
    };
  }

  throw new ValidationError('accountType must be bank_account or upi.');
};
