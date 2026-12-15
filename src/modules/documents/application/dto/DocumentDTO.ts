import type { DocumentDTO, DocumentEventDTO, DocumentType } from '../../domain/entities/Document.js';

export interface PlatformBillingConfig {
  legalName: string;
  gstin: string | null;
  pan: string | null;
  state: string;
  stateCode: string;
  registeredAddress: string;
  frontendUrl: string;
  backendUrl?: string;
  linkTtlHours?: number;
}

export interface DocumentDownloadResult {
  document: DocumentDTO;
  format: 'pdf' | 'html' | 'json';
  pdfBuffer?: Buffer;
  htmlContent?: string;
  filename: string;
}

export interface DocumentWithEventsResult {
  document: DocumentDTO;
  events: DocumentEventDTO[];
  downloadToken: string;
}

export interface DocumentListItemWithLink extends DocumentDTO {
  secureDownloadPath: string;
}

export interface IssueOrderDocumentsResult {
  orderSummaryId: string | null;
  sellerInvoiceIds: string[];
}

export interface ResendDocumentEmailInput {
  documentId: string;
  recipientEmail?: string;
  requestingUser: {
    id: string;
    role: string;
  };
}

export interface ListDocumentsInput {
  requestingUser: {
    id: string;
    role: string;
  };
  page?: number;
  limit?: number;
  documentType?: DocumentType | 'all';
  financialYear?: string;
  status?: string;
  orderId?: string;
  shopId?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}
