import type { DocumentDTO } from '../../domain/entities/Document.js';
import type { DocumentRepository } from '../ports/DocumentRepository.js';
import type { DocumentTokenPort } from '../ports/DocumentTokenPort.js';
import type { DocumentWithEventsResult } from '../dto/DocumentDTO.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export function canUserAccessDocument(
  doc: DocumentDTO,
  user: { id: string; role: string },
  sellerShopIds?: Set<string>,
): boolean {
  if (user.role === 'admin') return true;
  if (doc.recipientUserId === user.id) return true;
  if (user.role === 'shopkeeper' && doc.issuerType === 'shop') {
    if (sellerShopIds?.has(doc.issuerId)) return true;
  }
  return false;
}

export interface GetDocumentByIdDependencies {
  documentRepository: DocumentRepository;
  documentTokenService: DocumentTokenPort;
  getSellerShopIdsByOwner: (ownerId: string) => Promise<string[]>;
  linkTtlHours?: number;
}

export const createGetDocumentById = ({
  documentRepository,
  documentTokenService,
  getSellerShopIdsByOwner,
  linkTtlHours = 168,
}: GetDocumentByIdDependencies) => {
  return async (input: {
    documentId: string;
    requestingUser: { id: string; role: string };
  }): Promise<DocumentWithEventsResult> => {
    if (!input.requestingUser?.id) {
      throw new UnauthorizedError('Authentication required');
    }
    if (!input.documentId?.trim()) {
      throw new ValidationError('Document ID is required');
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
      throw new ForbiddenError('Access denied: You do not have permission to view this document');
    }

    const events = await documentRepository.findEventsByDocumentId(doc.id);
    const downloadToken = documentTokenService.createDownloadToken({
      documentId: doc.id,
      recipientUserId: doc.recipientUserId,
      ttlHours: linkTtlHours,
    });

    return {
      document: doc,
      events,
      downloadToken,
    };
  };
};

export type GetDocumentByIdUseCase = ReturnType<typeof createGetDocumentById>;
