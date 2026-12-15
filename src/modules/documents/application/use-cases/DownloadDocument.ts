import type { DocumentRepository } from '../ports/DocumentRepository.js';
import type { DocumentPdfPort } from '../ports/DocumentPdfPort.js';
import type { DocumentTokenPort } from '../ports/DocumentTokenPort.js';
import type { DocumentDownloadResult } from '../dto/DocumentDTO.js';
import { canUserAccessDocument } from './GetDocumentById.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';

export interface DownloadDocumentDependencies {
  documentRepository: DocumentRepository;
  documentPdfService: DocumentPdfPort;
  documentTokenService: DocumentTokenPort;
  getSellerShopIdsByOwner: (ownerId: string) => Promise<string[]>;
}

export const createDownloadDocument = ({
  documentRepository,
  documentPdfService,
  documentTokenService,
  getSellerShopIdsByOwner,
}: DownloadDocumentDependencies) => {
  return async (input: {
    documentId?: string;
    token?: string;
    format?: 'pdf' | 'html' | 'json';
    requestingUser?: { id: string; role: string } | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<DocumentDownloadResult> => {
    let targetDocId = input.documentId?.trim() || '';
    let viaToken = false;

    if (input.token) {
      const verified = documentTokenService.verifyDownloadToken(input.token);
      if (targetDocId && targetDocId !== verified.documentId) {
        throw new ForbiddenError('Token does not match requested document');
      }
      targetDocId = verified.documentId;
      viaToken = true;
    } else if (!input.requestingUser?.id) {
      throw new UnauthorizedError('Authentication or valid download token is required');
    }

    const doc = await documentRepository.findById(targetDocId);
    if (!doc) {
      throw new NotFoundError(`Document ${targetDocId} not found`);
    }

    if (!viaToken && input.requestingUser) {
      const shopIds =
        input.requestingUser.role === 'shopkeeper'
          ? new Set(await getSellerShopIdsByOwner(input.requestingUser.id))
          : undefined;

      if (!canUserAccessDocument(doc, input.requestingUser, shopIds)) {
        throw new ForbiddenError('Access denied to download this document');
      }
    }

    const format = input.format || 'pdf';
    const safeNumber = doc.documentNumber.replace(/[/\\]/g, '-');
    const filename = `${safeNumber}.${format === 'html' ? 'html' : format === 'json' ? 'json' : 'pdf'}`;

    await documentRepository
      .recordEvent({
        documentId: doc.id,
        eventType: viaToken ? 'link_verified' : 'downloaded',
        actorId: input.requestingUser?.id || doc.recipientUserId,
        actorRole: viaToken ? 'token_link' : input.requestingUser?.role || 'customer',
        channel: viaToken ? 'email_link' : 'api',
        ipAddress: input.ipAddress || null,
        userAgent: input.userAgent || null,
        metadata: { format },
      })
      .catch(() => {});

    if (format === 'json') {
      return { document: doc, format, filename };
    }

    if (format === 'html') {
      return {
        document: doc,
        format,
        htmlContent: documentPdfService.renderHtml(doc),
        filename,
      };
    }

    return {
      document: doc,
      format,
      pdfBuffer: documentPdfService.renderPdf(doc),
      filename,
    };
  };
};

export type DownloadDocumentUseCase = ReturnType<typeof createDownloadDocument>;
