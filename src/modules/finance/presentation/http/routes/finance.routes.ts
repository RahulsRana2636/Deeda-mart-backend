import { Router, type RequestHandler } from 'express';
import type { FinanceController } from '../controllers/FinanceController.js';
import {
  validateAdjustBalance,
  validateCommissionUpdate,
  validateCompletePayout,
  validateCreatePayoutAccount,
  validateRequestSettlement,
  validateReviewSettlement,
  validateUuidParam,
} from '../middlewares/financeValidation.js';

export const createFinanceRouter = (
  financeController: FinanceController,
  authenticate: RequestHandler,
  allowRoles: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();
  const sellerAuth = [authenticate, allowRoles('shopkeeper', 'admin')];
  const adminAuth = [authenticate, allowRoles('admin')];

  // ================= SELLER ROUTES =================
  router.get('/seller/overview', ...sellerAuth, financeController.getSellerOverview);
  router.get('/seller/ledger', ...sellerAuth, financeController.getSellerLedger);
  router.get('/seller/commission-report', ...sellerAuth, financeController.getSellerCommissionReport);

  router.get('/seller/payout-accounts', ...sellerAuth, financeController.listPayoutAccounts);
  router.post(
    '/seller/payout-accounts',
    ...sellerAuth,
    validateCreatePayoutAccount,
    financeController.addPayoutAccount,
  );
  router.patch(
    '/seller/payout-accounts/:accountId/primary',
    ...sellerAuth,
    validateUuidParam('accountId'),
    financeController.setPrimaryPayoutAccount,
  );
  router.delete(
    '/seller/payout-accounts/:accountId',
    ...sellerAuth,
    validateUuidParam('accountId'),
    financeController.deletePayoutAccount,
  );

  router.get('/seller/settlements', ...sellerAuth, financeController.listSellerSettlements);
  router.post(
    '/seller/settlements',
    ...sellerAuth,
    validateRequestSettlement,
    financeController.requestSettlement,
  );
  router.post(
    '/seller/settlements/:settlementId/cancel',
    ...sellerAuth,
    validateUuidParam('settlementId'),
    financeController.cancelSettlement,
  );

  // ================= ADMIN ROUTES =================
  router.get('/admin/overview', ...adminAuth, financeController.getAdminOverview);
  router.get('/admin/platform-ledger', ...adminAuth, financeController.getPlatformLedger);
  router.get('/admin/seller-balances', ...adminAuth, financeController.getAdminSellerBalances);
  router.post(
    '/admin/seller-balances/:shopId/adjust',
    ...adminAuth,
    validateUuidParam('shopId'),
    validateAdjustBalance,
    financeController.adjustSellerBalance,
  );

  router.get('/admin/settlements', ...adminAuth, financeController.listAdminSettlements);
  router.get(
    '/admin/settlements/:settlementId',
    ...adminAuth,
    validateUuidParam('settlementId'),
    financeController.getSettlementById,
  );
  router.post(
    '/admin/settlements/:settlementId/review',
    ...adminAuth,
    validateUuidParam('settlementId'),
    validateReviewSettlement,
    financeController.reviewSettlement,
  );
  router.post(
    '/admin/settlements/:settlementId/complete-payout',
    ...adminAuth,
    validateUuidParam('settlementId'),
    validateCompletePayout,
    financeController.completeSettlementPayout,
  );
  router.post(
    '/admin/settlements/:settlementId/fail-payout',
    ...adminAuth,
    validateUuidParam('settlementId'),
    financeController.failSettlementPayout,
  );

  router.patch(
    '/admin/payout-accounts/:accountId/verify',
    ...adminAuth,
    validateUuidParam('accountId'),
    financeController.verifyPayoutAccount,
  );

  router.get('/admin/settings', ...adminAuth, financeController.getSettings);
  router.put('/admin/settings', ...adminAuth, financeController.updateSettings);
  router.patch(
    '/admin/commission/shops/:shopId',
    ...adminAuth,
    validateUuidParam('shopId'),
    validateCommissionUpdate,
    financeController.updateShopCommission,
  );
  router.get('/admin/commission/audit-logs', ...adminAuth, financeController.listCommissionAuditLogs);
  router.get('/admin/reports/commissions', ...adminAuth, financeController.getCommissionReport);
  router.get('/admin/transactions', ...adminAuth, financeController.getTransactionHistory);

  return router;
};
