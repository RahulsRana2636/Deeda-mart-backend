import jwt from 'jsonwebtoken';
import type {
  DocumentDownloadTokenPayload,
  DocumentTokenPort,
} from '../../application/ports/DocumentTokenPort.js';
import { UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface DocumentTokenServiceConfig {
  secret: string;
  defaultTtlHours?: number;
}

export const createDocumentTokenService = ({
  secret,
  defaultTtlHours = 168,
}: DocumentTokenServiceConfig): DocumentTokenPort => {
  if (!secret || secret.trim().length < 16) {
    throw new Error('DocumentTokenService requires a secret of at least 16 characters');
  }

  return {
    createDownloadToken({ documentId, recipientUserId, ttlHours }) {
      const hours = Math.max(1, ttlHours ?? defaultTtlHours);
      return jwt.sign(
        {
          documentId,
          recipientUserId,
          purpose: 'document_download',
        },
        secret,
        {
          algorithm: 'HS256',
          expiresIn: `${hours}h`,
        },
      );
    },

    verifyDownloadToken(token: string): DocumentDownloadTokenPayload {
      if (!token || !token.trim()) {
        throw new UnauthorizedError('Document access token is required');
      }
      try {
        const decoded = jwt.verify(token.trim(), secret, {
          algorithms: ['HS256'],
        }) as DocumentDownloadTokenPayload;

        if (
          !decoded ||
          decoded.purpose !== 'document_download' ||
          !decoded.documentId ||
          !decoded.recipientUserId
        ) {
          throw new UnauthorizedError('Invalid document access token payload');
        }
        return decoded;
      } catch (err) {
        if (err instanceof UnauthorizedError) throw err;
        throw new UnauthorizedError('Document download link is invalid or has expired');
      }
    },
  };
};
