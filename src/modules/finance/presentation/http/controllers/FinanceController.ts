import type { Request, Response, NextFunction } from 'express';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';
import type { GetSellerFinanceOverviewUseCases } from '../../../application/use-cases/GetSellerFinanceOverview.js';
import type { ManageSellerPayoutAccountsUseCases } from '../../../application/use-cases/ManageSellerPayoutAccounts.js';
import type { RequestSellerSettlementUseCase } from '../../../application/use-cases/RequestSellerSettlement.js';
import type { CancelSellerSettlementUseCase } from '../../../application/use-cases/CancelSellerSettlement.js';
import type { AdminSettlementUseCases } from '../../../application/use-cases/AdminSettlementUseCases.js';
import type { AdminPlatformEarningsUseCases } from '../../../application/use-cases/AdminPlatformEarningsUseCases.js';

interface RequestWithUser extends Request {
  user?: {
    id: string;
    role: string;
  };
}

export interface FinanceControllerDependencies {
  sellerFinanceOverview: GetSellerFinanceOverviewUseCases;
  payoutAccounts: ManageSellerPayoutAccountsUseCases;
  requestSellerSettlement: RequestSellerSettlementUseCase;
  cancelSellerSettlement: CancelSellerSettlementUseCase;
  adminSettlements: AdminSettlementUseCases;
  adminPlatformEarnings: AdminPlatformEarningsUseCases;
}

const getIdempotencyKey = (req: Request): string | undefined => {
  const header = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  if (typeof req.body?.idempotencyKey === 'string' && req.body.idempotencyKey.trim()) {
    return req.body.idempotencyKey.trim();
  }
  return undefined;
};

export const createFinanceController = (deps: FinanceControllerDependencies) => ({
  // ================= SELLER ENDPOINTS =================
  async getSellerOverview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.sellerFinanceOverview.getOverview({
        actorId: userId,
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getSellerLedger(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.sellerFinanceOverview.getSellerLedger({
        actorId: userId,
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        entryType: req.query.entryType as string | undefined,
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getSellerCommissionReport(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.sellerFinanceOverview.getSellerCommissionReport({
        actorId: userId,
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async listPayoutAccounts(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.payoutAccounts.listAccounts({
        actorId: userId,
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async addPayoutAccount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.payoutAccounts.addAccount({
        actorId: userId,
        actorRole: req.user?.role || '',
        ...req.body,
      });
      res.status(201).json({ success: true, message: 'Payout account saved', data });
    } catch (err) {
      next(err);
    }
  },

  async setPrimaryPayoutAccount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.payoutAccounts.setPrimary({
        actorId: userId,
        actorRole: req.user?.role || '',
        accountId: String(req.params.accountId),
      });
      res.status(200).json({ success: true, message: 'Primary payout account updated', data });
    } catch (err) {
      next(err);
    }
  },

  async deletePayoutAccount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.payoutAccounts.removeAccount({
        actorId: userId,
        actorRole: req.user?.role || '',
        accountId: String(req.params.accountId),
      });
      res.status(200).json({ success: true, message: 'Payout account deleted', data });
    } catch (err) {
      next(err);
    }
  },

  async listSellerSettlements(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.adminSettlements.listSellerSettlements({
        actorId: userId,
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        status: req.query.status as string | undefined,
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async requestSettlement(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.requestSellerSettlement({
        actorId: userId,
        actorRole: req.user?.role || '',
        shopId: req.body.shopId,
        payoutAccountId: req.body.payoutAccountId,
        requestedAmount: req.body.requestedAmount,
        sellerNotes: req.body.sellerNotes,
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(201).json({ success: true, message: 'Settlement request submitted', data });
    } catch (err) {
      next(err);
    }
  },

  async cancelSettlement(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const data = await deps.cancelSellerSettlement({
        actorId: userId,
        actorRole: req.user?.role || '',
        settlementId: String(req.params.settlementId),
        reason: req.body?.reason,
      });
      res.status(200).json({ success: true, message: 'Settlement request cancelled', data });
    } catch (err) {
      next(err);
    }
  },

  // ================= ADMIN ENDPOINTS =================
  async getAdminOverview(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.getOverview({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getPlatformLedger(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.getPlatformLedger({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        entryType: req.query.entryType as string | undefined,
        direction: req.query.direction as 'credit' | 'debit' | undefined,
        shopId: req.query.shopId as string | undefined,
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getAdminSellerBalances(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.getSellerBalances({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        search: req.query.search as string | undefined,
        onlyNegative: req.query.onlyNegative === 'true',
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async adjustSellerBalance(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.adjustSellerBalance({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        shopId: String(req.params.shopId),
        entryType: req.body.entryType || 'manual_adjustment',
        amount: Number(req.body.amount),
        bucket: req.body.bucket || 'available',
        reason: req.body.reason,
        orderId: req.body.orderId,
        refundId: req.body.refundId,
        affectsPlatformEarnings: Boolean(req.body.affectsPlatformEarnings),
        idempotencyKey: getIdempotencyKey(req),
      });
      res.status(200).json({ success: true, message: 'Seller balance adjustment recorded', data });
    } catch (err) {
      next(err);
    }
  },

  async listAdminSettlements(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminSettlements.listSellerSettlements({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        status: req.query.status as string | undefined,
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getSettlementById(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminSettlements.getSettlementById({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        settlementId: String(req.params.settlementId),
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async reviewSettlement(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminSettlements.reviewSettlement({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        settlementId: String(req.params.settlementId),
        decision: req.body.decision,
        approvedAmount: req.body.approvedAmount !== undefined ? Number(req.body.approvedAmount) : undefined,
        adminNotes: req.body.adminNotes,
        reason: req.body.reason,
      });
      res.status(200).json({ success: true, message: `Settlement ${req.body.decision}`, data });
    } catch (err) {
      next(err);
    }
  },

  async completeSettlementPayout(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminSettlements.completePayout({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        settlementId: String(req.params.settlementId),
        payoutMethod: req.body.payoutMethod,
        payoutReference: req.body.payoutReference,
        payoutFeeAmount: req.body.payoutFeeAmount !== undefined ? Number(req.body.payoutFeeAmount) : 0,
        adminNotes: req.body.adminNotes,
      });
      res.status(200).json({ success: true, message: 'Settlement payout completed', data });
    } catch (err) {
      next(err);
    }
  },

  async failSettlementPayout(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminSettlements.failPayout({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        settlementId: String(req.params.settlementId),
        failureReason: req.body.failureReason,
        releaseFunds: Boolean(req.body.releaseFunds),
      });
      res.status(200).json({ success: true, message: 'Settlement payout marked failed', data });
    } catch (err) {
      next(err);
    }
  },

  async verifyPayoutAccount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.payoutAccounts.verifyAccount({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        accountId: String(req.params.accountId),
        status: req.body.status,
        rejectionReason: req.body.rejectionReason,
      });
      res.status(200).json({ success: true, message: 'Payout account verification updated', data });
    } catch (err) {
      next(err);
    }
  },

  async getSettings(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.getSettings({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async updateSettings(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.updateSettings({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        ...req.body,
      });
      res.status(200).json({ success: true, message: 'Finance settings updated', data });
    } catch (err) {
      next(err);
    }
  },

  async updateShopCommission(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.updateShopCommissionRate({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        shopId: String(req.params.shopId),
        newRateBps: Number(req.body.newRateBps),
        reason: req.body.reason,
      });
      res.status(200).json({ success: true, message: 'Shop commission rate updated', data });
    } catch (err) {
      next(err);
    }
  },

  async listCommissionAuditLogs(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.listCommissionAuditLogs({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getCommissionReport(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.getCommissionReport({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        shopId: req.query.shopId as string | undefined,
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },

  async getTransactionHistory(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await deps.adminPlatformEarnings.getFinancialTransactionHistory({
        actorId: req.user?.id || '',
        actorRole: req.user?.role || '',
        source: (req.query.source as any) || 'all',
        shopId: req.query.shopId as string | undefined,
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
});

export type FinanceController = ReturnType<typeof createFinanceController>;
