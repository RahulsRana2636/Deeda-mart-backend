import { Router, type RequestHandler } from 'express';
import type { DocumentController } from '../controllers/DocumentController.js';
import {
  validateDownloadFormat,
  validateIssueSellerInvoice,
  validateUuidParam,
} from '../middlewares/documentValidation.js';

export const createDocumentRouter = (
  controller: DocumentController,
  authenticate: RequestHandler,
  allowRoles?: (...roles: string[]) => RequestHandler,
): Router => {
  const router = Router();
  const sellerOrAdmin = allowRoles ? [authenticate, allowRoles('shopkeeper', 'admin')] : [authenticate];

  // Signed-token email link download (stateless HMAC-SHA256 verification)
  router.get(
    '/public/download',
    validateDownloadFormat,
    controller.publicDownloadDocument.bind(controller),
  );

  // Seller & Admin GST summary & CSV export
  router.get(
    '/gst-summary',
    ...sellerOrAdmin,
    controller.getGstSummary.bind(controller),
  );

  // List paginated document history scoped to role
  router.get(
    '/',
    authenticate,
    controller.listDocuments.bind(controller),
  );

  // Order-scoped document bundle
  router.get(
    '/order/:orderId',
    authenticate,
    validateUuidParam('orderId'),
    controller.getOrderDocuments.bind(controller),
  );

  // Manual Seller Invoice issuance for a package
  router.post(
    '/orders/:orderId/issue-seller-invoice',
    ...sellerOrAdmin,
    validateUuidParam('orderId'),
    validateIssueSellerInvoice,
    controller.issueSellerInvoice.bind(controller),
  );

  // Single document detail + audit events
  router.get(
    '/:documentId',
    authenticate,
    validateUuidParam('documentId'),
    controller.getDocumentById.bind(controller),
  );

  // Authenticated PDF / HTML / JSON download
  router.get(
    '/:documentId/download',
    authenticate,
    validateUuidParam('documentId'),
    validateDownloadFormat,
    controller.downloadDocument.bind(controller),
  );

  // Email document copy (PDF attachment + secure link)
  router.post(
    '/:documentId/email',
    authenticate,
    validateUuidParam('documentId'),
    controller.resendEmail.bind(controller),
  );

  return router;
};
