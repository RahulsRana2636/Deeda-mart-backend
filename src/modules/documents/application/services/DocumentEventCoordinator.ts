import type { DocumentRepository, IssueDocumentResult } from '../ports/DocumentRepository.js';
import type { DocumentPdfPort } from '../ports/DocumentPdfPort.js';
import type { DocumentTokenPort } from '../ports/DocumentTokenPort.js';
import type { EmailAttachment } from '../../../notifications/application/ports/EmailTransportPort.js';
import type { IssueOrderSummaryUseCase } from '../use-cases/IssueOrderSummary.js';
import type { IssueSellerInvoiceUseCase } from '../use-cases/IssueSellerInvoice.js';
import type { IssuePaymentReceiptUseCase } from '../use-cases/IssuePaymentReceipt.js';
import type { IssueCreditNoteUseCase } from '../use-cases/IssueCreditNote.js';
import type { SendNotificationEmailUseCase } from '../../../notifications/application/use-cases/SendNotificationEmail.js';
import { renderEmailByTemplate } from '../../../notifications/infrastructure/templates/templateRegistry.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface DocumentEventCoordinatorDependencies {
  documentRepository: DocumentRepository;
  documentPdfService: DocumentPdfPort;
  documentTokenService: DocumentTokenPort;
  issueOrderSummary: IssueOrderSummaryUseCase;
  issueSellerInvoice: IssueSellerInvoiceUseCase;
  issuePaymentReceipt: IssuePaymentReceiptUseCase;
  issueCreditNote: IssueCreditNoteUseCase;
  sendNotificationEmail: SendNotificationEmailUseCase;
  frontendUrl: string;
  backendPublicUrl: string;
  linkTtlHours?: number;
  attachPdfInEmail?: boolean;
}

export interface DocumentEventCoordinator {
  createAttachmentResolver(): (payload: Record<string, unknown>) => Promise<EmailAttachment[]>;
  onOrderPlaced(orderId: string): Promise<void>;
  onPaymentSucceeded(params: {
    orderId: string;
    paymentId?: string;
    gatewayPaymentId?: string;
    amount?: number;
    paymentMethod?: string | null;
    paidAt?: string;
  }): Promise<void>;
  onSellerStatusUpdated(params: {
    orderId: string;
    sellerOrderId: string;
    newStatus: string;
  }): Promise<void>;
  onRefundCompleted(params: {
    orderId: string;
    refundRecordId?: string | null;
  }): Promise<void>;
}

const DISPATCH_INVOICE_STATUSES = new Set([
  'packed',
  'ready_for_pickup',
  'shipped',
  'delivered',
]);

export const createDocumentEventCoordinator = (
  deps: DocumentEventCoordinatorDependencies,
): DocumentEventCoordinator => {
  const cleanFrontend = deps.frontendUrl.replace(/\/+$/, '');
  const cleanBackend = deps.backendPublicUrl.replace(/\/+$/, '');
  const ttlHours = deps.linkTtlHours ?? 168;
  const attachPdf = deps.attachPdfInEmail !== false;

  const dispatchDocumentEmail = async (issued: IssueDocumentResult, eventName: string) => {
    if (issued.isIdempotentReplay) return;

    const doc = await deps.documentRepository.findById(issued.id);
    if (!doc) return;

    const recipientEmail =
      doc.snapshotData.recipient?.email ||
      (await deps.documentRepository.getUserEmail(doc.recipientUserId));
    if (!recipientEmail) return;

    const token = deps.documentTokenService.createDownloadToken({
      documentId: doc.id,
      recipientUserId: doc.recipientUserId,
      ttlHours,
    });
    const secureDownloadUrl = `${cleanBackend}/api/documents/public/download?token=${encodeURIComponent(token)}&format=pdf`;
    const portalUrl = `${cleanFrontend}/documents`;

    const payload = {
      recipientName: doc.recipientName,
      documentId: doc.id,
      documentTitle: doc.snapshotData.title,
      documentNumber: doc.documentNumber,
      documentType: doc.documentType,
      issuerName: doc.issuerName,
      issuerGstin: doc.issuerGstin,
      orderNumber: doc.snapshotData.orderNumber || null,
      originalDocumentNumber: doc.snapshotData.originalDocumentNumber || null,
      grandTotalAmount: doc.grandTotalAmount,
      currency: doc.currency,
      secureDownloadUrl,
      portalUrl,
      attachPdf,
    };

    const rendered = renderEmailByTemplate('documents/document-copy', payload);

    const res = await deps.sendNotificationEmail({
      eventName,
      recipientEmail,
      recipientRole: 'customer',
      templateName: 'documents/document-copy',
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      payload,
      idempotencyKey: `doc-email:${doc.id}`,
      correlationId: doc.id,
    });

    await deps.documentRepository
      .recordEvent({
        documentId: doc.id,
        eventType: res.status === 'sent' ? 'emailed' : res.status === 'skipped_duplicate' ? 'emailed' : 'email_failed',
        actorRole: 'system',
        channel: 'email',
        metadata: {
          recipientEmail,
          emailStatus: res.status,
          emailLogId: res.emailLogId,
        },
      })
      .catch(() => {});
  };

  return {
    createAttachmentResolver() {
      return async (payload: Record<string, unknown>): Promise<EmailAttachment[]> => {
        if (!attachPdf || !payload || !payload.attachPdf || typeof payload.documentId !== 'string') {
          return [];
        }
        const doc = await deps.documentRepository.findById(payload.documentId);
        if (!doc) return [];
        const pdfBuffer = deps.documentPdfService.renderPdf(doc);
        const safeName = doc.documentNumber.replace(/[/\\]/g, '-');
        return [
          {
            filename: `${safeName}.pdf`,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
        ];
      };
    },

    async onOrderPlaced(orderId: string) {
      try {
        await deps.issueOrderSummary({ orderId, actorRole: 'system' });
      } catch (err) {
        logger.warn('Failed to issue OrderSummary on order.placed', {
          orderId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },

    async onPaymentSucceeded(params) {
      try {
        await deps.issueOrderSummary({ orderId: params.orderId, actorRole: 'system' }).catch(() => {});
        const receipt = await deps.issuePaymentReceipt({
          orderId: params.orderId,
          paymentId: params.paymentId,
          gatewayPaymentId: params.gatewayPaymentId,
          amount: params.amount,
          paymentMethod: params.paymentMethod,
          paidAt: params.paidAt,
          actorRole: 'system',
        });
        await dispatchDocumentEmail(receipt, 'document.payment_receipt_issued');
      } catch (err) {
        logger.warn('Failed to issue PaymentReceipt on payment.succeeded', {
          orderId: params.orderId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },

    async onSellerStatusUpdated(params) {
      try {
        if (DISPATCH_INVOICE_STATUSES.has(params.newStatus)) {
          const invoice = await deps.issueSellerInvoice({
            orderId: params.orderId,
            sellerOrderId: params.sellerOrderId,
            actorRole: 'system',
          });
          await dispatchDocumentEmail(invoice, 'document.seller_invoice_issued');
        }

        if (params.newStatus === 'delivered') {
          const order = await deps.documentRepository.getOrderContext(params.orderId);
          if (order && (order.paymentMethod || 'cod') === 'cod') {
            const receipt = await deps.issuePaymentReceipt({
              orderId: params.orderId,
              paymentMethod: 'cod',
              amount: order.grandTotal,
              actorRole: 'system',
            });
            await dispatchDocumentEmail(receipt, 'document.payment_receipt_issued');
          }
        }
      } catch (err) {
        logger.warn('Failed to issue SellerInvoice/Receipt on seller status update', {
          orderId: params.orderId,
          sellerOrderId: params.sellerOrderId,
          newStatus: params.newStatus,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },

    async onRefundCompleted(params) {
      if (!params.refundRecordId) return;
      try {
        const docs = await deps.issueCreditNote({
          refundId: params.refundRecordId,
          actorRole: 'system',
        });
        for (const doc of docs) {
          await dispatchDocumentEmail(doc, 'document.credit_note_issued');
        }
      } catch (err) {
        logger.warn('Failed to issue CreditNote/RefundReceipt on refund completion', {
          orderId: params.orderId,
          refundRecordId: params.refundRecordId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
};
