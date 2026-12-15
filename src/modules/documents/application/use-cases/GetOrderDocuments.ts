import type { DocumentDTO } from '../../domain/entities/Document.js';
import type { DocumentRepository } from '../ports/DocumentRepository.js';
import type { DocumentTokenPort } from '../ports/DocumentTokenPort.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';

export interface GetOrderDocumentsDependencies {
  documentRepository: DocumentRepository;
  documentTokenService: DocumentTokenPort;
  getSellerShopIdsByOwner: (ownerId: string) => Promise<string[]>;
  linkTtlHours?: number;
}

export const createGetOrderDocuments = ({
  documentRepository,
  documentTokenService,
  getSellerShopIdsByOwner,
  linkTtlHours = 168,
}: GetOrderDocumentsDependencies) => {
  return async (input: {
    orderId: string;
    requestingUser: { id: string; role: string };
  }): Promise<Array<DocumentDTO & { downloadToken: string }>> => {
    if (!input.requestingUser?.id) {
      throw new UnauthorizedError('Authentication required');
    }

    const order = await documentRepository.getOrderContext(input.orderId.trim());
    if (!order) {
      throw new NotFoundError(`Order ${input.orderId} not found`);
    }

    const { id: userId, role } = input.requestingUser;
    let sellerShopIds: Set<string> | null = null;

    if (role === 'admin') {
      // allowed
    } else if (order.userId === userId) {
      // customer owner allowed
    } else if (role === 'shopkeeper') {
      const owned = new Set(await getSellerShopIdsByOwner(userId));
      const ownsAnyPackage = order.sellerOrders.some((so) => owned.has(so.shopId));
      if (!ownsAnyPackage) {
        throw new ForbiddenError('Access denied: Order does not belong to your shop');
      }
      sellerShopIds = owned;
    } else {
      throw new ForbiddenError('Access denied to order documents');
    }

    const docs = await documentRepository.findByOrderId(order.orderId);
    const visibleDocs = sellerShopIds
      ? docs.filter((d) => d.issuerType === 'shop' && sellerShopIds!.has(d.issuerId))
      : docs;

    return visibleDocs.map((doc) => ({
      ...doc,
      downloadToken: documentTokenService.createDownloadToken({
        documentId: doc.id,
        recipientUserId: doc.recipientUserId,
        ttlHours: linkTtlHours,
      }),
    }));
  };
};

export type GetOrderDocumentsUseCase = ReturnType<typeof createGetOrderDocuments>;
