import type { DocumentRepository } from '../ports/DocumentRepository.js';
import type { DocumentTokenPort } from '../ports/DocumentTokenPort.js';
import type { ResendDocumentEmailInput } from '../dto/DocumentDTO.js';
import { canUserAccessDocument } from './GetDocumentById.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';
import type { SendNotificationEmailUseCase } from '../../../notifications/application/use-cases/SendNotificationEmail.js';

export interface ResendDocumentEmailDependencies {
  documentRepository: DocumentRepository;
  documentTokenService: DocumentTokenPort;
  getSellerShopIdsByOwner: (ownerId: string) => Promise<string[]>;
  sendNotificationEmail: SendNotificationEmailUseCase;
  frontendUrl: string;
  backendPublicUrl?: string;
  linkTtlHours?: number;
  attachPdf?: boolean;
}

export const createResendDocumentEmail = ({
  documentRepository,
  documentTokenService,
  getSellerShopIdsByOwner,
  sendNotificationEmail,
  frontendUrl,
  backendPublicUrl,
  linkTtlHours = 168,
  attachPdf = true,
}: ResendDocumentEmailDependencies) => {
  const cleanFrontend = frontendUrl.replace(/\/+$/, '');
  const cleanBackend = (backendPublicUrl || frontendUrl.replace(':3000', ':5000')).replace(/\/+$/, '');

  return async (input: ResendDocumentEmailInput) => {
    if (!input.requestingUser?.id) {
      throw new UnauthorizedError('Authentication required');
    }

    const doc = await documentRepository.findById(input.documentId.trim());
    if (!doc) {
      throw new NotFoundError(`Document ${input.documentId} not found`);
    }

    const shopIds =
      input.requestingUser.role === 'shopkeeper'
        ? new Set(await getSellerShopIdsByOwner(input.requestingUser.id))
        : undefined;

    if (!canUserAccessDocument(doc, input.requestingUser, shopIds)) {
      throw new ForbiddenError('Access denied to email this document');
    }

    const emailAddress =
      input.recipientEmail?.trim() ||
      doc.snapshotData.recipient?.email ||
      (await documentRepository.getUserEmail(doc.recipientUserId));

    if (!emailAddress) {
      throw new NotFoundError('No recipient email address available for this document');
    }

    const token = documentTokenService.createDownloadToken({
      documentId: doc.id,
      recipientUserId: doc.recipientUserId,
      ttlHours: linkTtlHours,
    });
    const secureDownloadUrl = `${cleanBackend}/api/documents/public/download?token=${encodeURIComponent(token)}&format=pdf`;
    const portalUrl = `${cleanFrontend}/documents`;

    const title = doc.snapshotData.title || doc.documentType.replace(/_/g, ' ').toUpperCase();
    const orderNum = doc.snapshotData.orderNumber || '';
    const subject = `${title} ${doc.documentNumber}${orderNum ? ` — Order #${orderNum}` : ''} | Deeda-Mart`;

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;color:#0f172a;">
        <h2 style="margin:0 0 8px;">${title}</h2>
        <p style="color:#475569;margin:0 0 16px;">Document Number: <strong>${doc.documentNumber}</strong></p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;margin-bottom:16px;">
          <div><strong>Issuer:</strong> ${doc.issuerName}${doc.issuerGstin ? ` (GSTIN: ${doc.issuerGstin})` : ''}</div>
          ${orderNum ? `<div><strong>Order #:</strong> ${orderNum}</div>` : ''}
          <div><strong>Amount:</strong> INR ${doc.grandTotalAmount.toFixed(2)}</div>
        </div>
        <p>
          <a href="${secureDownloadUrl}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:bold;">
            Download Official PDF
          </a>
          <a href="${portalUrl}" style="display:inline-block;margin-left:10px;color:#4f46e5;text-decoration:none;font-weight:bold;">
            View Document History
          </a>
        </p>
        <p style="font-size:12px;color:#64748b;margin-top:18px;">
          ${attachPdf ? 'A PDF copy is attached to this email. ' : ''}This secure link expires in ${linkTtlHours} hours.
        </p>
      </div>
    `;

    const text = `${title} (${doc.documentNumber})\nIssuer: ${doc.issuerName}\nAmount: INR ${doc.grandTotalAmount.toFixed(2)}\nDownload PDF: ${secureDownloadUrl}\nDocument History: ${portalUrl}`;

    const result = await sendNotificationEmail({
      eventName: 'document.emailed',
      recipientEmail: emailAddress,
      recipientRole: 'customer',
      templateName: 'documents/document-copy',
      subject,
      html,
      text,
      payload: {
        documentId: doc.id,
        documentNumber: doc.documentNumber,
        documentType: doc.documentType,
        attachPdf,
        secureDownloadUrl,
      },
      correlationId: doc.id,
    });

    await documentRepository
      .recordEvent({
        documentId: doc.id,
        eventType: result.status === 'sent' ? 'emailed' : 'email_failed',
        actorId: input.requestingUser.id,
        actorRole: input.requestingUser.role,
        channel: 'email',
        metadata: {
          recipientEmail: emailAddress,
          emailStatus: result.status,
          emailLogId: result.emailLogId,
        },
      })
      .catch(() => {});

    return {
      documentId: doc.id,
      documentNumber: doc.documentNumber,
      recipientEmail: emailAddress,
      emailStatus: result.status,
      emailLogId: result.emailLogId,
      secureDownloadUrl,
    };
  };
};

export type ResendDocumentEmailUseCase = ReturnType<typeof createResendDocumentEmail>;
