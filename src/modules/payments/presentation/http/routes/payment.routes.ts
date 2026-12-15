import { Router } from 'express';
import type { RequestHandler } from 'express';
import type { PaymentController } from '../controllers/PaymentController.js';
import {
  validateInitiatePayment,
  validateAbortPayment,
  validateTimeoutPayment,
  validateProcessRefund,
  validateRefundId,
  validateRequestCustomerRefund,
  validateManualRefundResolve,
} from '../middlewares/paymentValidation.js';

export const createPaymentRouter = (
  paymentController: PaymentController,
  authenticate: RequestHandler,
  allowRoles?: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();
  const refundAuth = allowRoles
    ? [authenticate, allowRoles('admin', 'shopkeeper')]
    : [authenticate];
  const adminAuth = allowRoles
    ? [authenticate, allowRoles('admin')]
    : [authenticate];

  // POST /api/payments/initiate - Protected
  router.post(
    '/initiate',
    authenticate,
    validateInitiatePayment,
    paymentController.initiatePayment,
  );

  // POST /api/payments/abort - Protected (handles modal.ondismiss without attempting payment)
  router.post(
    '/abort',
    authenticate,
    validateAbortPayment,
    paymentController.abortPayment,
  );

  // POST /api/payments/timeout - Protected (fails unconfirmed online payment when webhook times out)
  router.post(
    '/timeout',
    authenticate,
    validateTimeoutPayment,
    paymentController.timeoutPayment,
  );

  // POST /api/payments/refund - Protected (admin/shopkeeper refund with optional inventory restock)
  if (paymentController.processRefund) {
    router.post(
      '/refund',
      ...refundAuth,
      validateProcessRefund,
      paymentController.processRefund,
    );
  }

  // Phase 8 Refund Lifecycle & Seller Commission Ledger Routes
  if (paymentController.requestCustomerRefund) {
    router.post(
      '/refunds/request',
      authenticate,
      validateRequestCustomerRefund,
      paymentController.requestCustomerRefund,
    );
  }
  if (paymentController.getMyRefunds) {
    router.get('/refunds/my', authenticate, paymentController.getMyRefunds);
  }
  if (paymentController.getSellerLedger) {
    router.get('/seller/ledger', ...refundAuth, paymentController.getSellerLedger);
  }
  if (paymentController.getAdminRefunds) {
    router.get('/admin/refunds', ...adminAuth, paymentController.getAdminRefunds);
  }
  if (paymentController.getRefundAuditLogs) {
    router.get('/admin/refunds/audit', ...adminAuth, paymentController.getRefundAuditLogs);
  }
  if (paymentController.retryRefundException) {
    router.post(
      '/admin/refunds/:refundId/retry',
      ...adminAuth,
      validateRefundId,
      paymentController.retryRefundException,
    );
  }
  if (paymentController.syncGatewayRefundStatus) {
    router.post(
      '/refunds/:refundId/sync',
      authenticate,
      validateRefundId,
      paymentController.syncGatewayRefundStatus,
    );
  }
  if (paymentController.resolveManualRefund) {
    router.post(
      '/admin/refunds/:refundId/resolve-manual',
      ...adminAuth,
      validateRefundId,
      validateManualRefundResolve,
      paymentController.resolveManualRefund,
    );
  }
  if (paymentController.getRefundById) {
    router.get('/refunds/:refundId', authenticate, validateRefundId, paymentController.getRefundById);
  }

  // POST /api/payments/webhook/razorpay - Sole authoritative settlement path (HMAC verified)
  router.post(
    '/webhook/razorpay',
    paymentController.handleWebhook,
  );

  return router;
};
