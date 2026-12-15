import type { DocumentRepository, PaginatedDocumentsResult } from '../ports/DocumentRepository.js';
import type { ListDocumentsInput } from '../dto/DocumentDTO.js';
import { ForbiddenError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface ListDocumentsDependencies {
  documentRepository: DocumentRepository;
}

export const createListDocuments = ({ documentRepository }: ListDocumentsDependencies) => {
  return async (input: ListDocumentsInput): Promise<PaginatedDocumentsResult> => {
    const { id: userId, role } = input.requestingUser || {};
    if (!userId) {
      throw new UnauthorizedError('Authentication required to view documents');
    }

    const page = Math.max(1, Number(input.page || 1));
    const limit = Math.min(100, Math.max(1, Number(input.limit || 15)));

    if (role === 'admin') {
      return documentRepository.listDocuments({
        page,
        limit,
        issuerId: input.shopId,
        orderId: input.orderId,
        documentType: input.documentType,
        financialYear: input.financialYear,
        status: input.status,
        search: input.search,
        startDate: input.startDate,
        endDate: input.endDate,
      });
    }

    if (role === 'shopkeeper') {
      return documentRepository.listDocuments({
        page,
        limit,
        sellerId: userId,
        issuerId: input.shopId,
        orderId: input.orderId,
        documentType: input.documentType,
        financialYear: input.financialYear,
        status: input.status,
        search: input.search,
        startDate: input.startDate,
        endDate: input.endDate,
      });
    }

    if (role === 'user' || role === 'customer' || role === 'wholesaler') {
      return documentRepository.listDocuments({
        page,
        limit,
        recipientUserId: userId,
        orderId: input.orderId,
        documentType: input.documentType,
        financialYear: input.financialYear,
        status: input.status,
        search: input.search,
        startDate: input.startDate,
        endDate: input.endDate,
      });
    }

    throw new ForbiddenError('Insufficient permissions to list documents');
  };
};

export type ListDocumentsUseCase = ReturnType<typeof createListDocuments>;
