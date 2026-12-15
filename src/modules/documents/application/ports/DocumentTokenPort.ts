export interface DocumentDownloadTokenPayload {
  documentId: string;
  recipientUserId: string;
  purpose: 'document_download';
  iat?: number;
  exp?: number;
}

export interface DocumentTokenPort {
  createDownloadToken(params: {
    documentId: string;
    recipientUserId: string;
    ttlHours?: number;
  }): string;
  verifyDownloadToken(token: string): DocumentDownloadTokenPayload;
}
