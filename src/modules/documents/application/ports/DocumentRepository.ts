import type {
  DocumentDTO,
  DocumentEventDTO,
  DocumentEventType,
  DocumentIssuerType,
  DocumentLineItemDTO,
  DocumentSnapshot,
  DocumentType,
} from '../../domain/entities/Document.js';

export interface IssueDocumentParams {
  idempotencyKey: string;
  documentType: DocumentType;
  financialYear: string;
  seriesPrefix: string;
  issuerType: DocumentIssuerType;
  issuerId: string;
  issuerName: string;
  issuerGstin?: string | null;
  issuerStateCode?: string | null;
  recipientUserId: string;
  recipientName: string;
  recipientGstin?: string | null;
  orderId?: string | null;
  sellerOrderId?: string | null;
  paymentId?: string | null;
  transactionId?: string | null;
  refundId?: string | null;
  parentDocumentId?: string | null;
  currency?: string;
  subtotalAmount: number;
  discountAmount: number;
  shippingAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  grandTotalAmount: number;
  placeOfSupplyState?: string | null;
  placeOfSupplyCode?: string | null;
  isInterState: boolean;
  isUtgst: boolean;
  isGstApplicable: boolean;
  snapshotData: DocumentSnapshot;
  contentHash: string;
  lineItems: DocumentLineItemDTO[];
  actorId?: string | null;
  actorRole?: string;
}

export interface IssueDocumentResult {
  id: string;
  documentNumber: string;
  documentType: DocumentType;
  status: string;
  issuedAt: string;
  isIdempotentReplay: boolean;
}

export interface ListDocumentsQuery {
  page?: number;
  limit?: number;
  recipientUserId?: string;
  issuerId?: string;
  sellerId?: string;
  orderId?: string;
  documentType?: DocumentType | 'all';
  financialYear?: string;
  status?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}

export interface PaginatedDocumentsResult {
  documents: DocumentDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface GstSummaryRow {
  financialYear: string;
  documentType: DocumentType;
  documentCount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  grandTotalAmount: number;
}

export interface DocumentOrderContext {
  orderId: string;
  orderNumber: string;
  userId: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string | null;
  currency: string;
  subtotal: number;
  discountTotal: number;
  couponDiscountTotal?: number;
  couponCodeSnapshot?: string | null;
  shippingTotal: number;
  taxTotal: number;
  grandTotal: number;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  buyerGstin: string | null;
  buyerBusinessName: string | null;
  placeOfSupplyState: string | null;
  placeOfSupplyCode: string | null;
  shippingAddressSnapshot: Record<string, any>;
  createdAt: string;
  payment: {
    id: string;
    gateway: string;
    gatewayOrderId: string | null;
    gatewayPaymentId: string | null;
    paymentMethod: string | null;
    amount: number;
    currency: string;
    status: string;
    paidAt: string | null;
    transactionId: string | null;
  } | null;
  sellerOrders: Array<{
    id: string;
    sellerOrderNumber: string;
    shopId: string;
    sellerId: string;
    shopNameSnapshot: string;
    sellerLegalName: string;
    sellerGstin: string | null;
    sellerPan: string | null;
    sellerState: string | null;
    sellerStateCode: string | null;
    sellerAddress: string | null;
    sellerRegistrationType: 'regular' | 'composition' | 'unregistered';
    status: string;
    subtotal: number;
    discountTotal: number;
    couponDiscountTotal?: number;
    shippingTotal: number;
    taxTotal: number;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    totalAmount: number;
    commissionRateBps: number;
    commissionAmount: number;
    items: Array<{
      id: string;
      productId: string | null;
      productName: string;
      productSku: string | null;
      hsnCode: string | null;
      gstRate: number;
      taxCategory: string;
      isTaxInclusive: boolean;
      selectedVariant: Record<string, unknown>;
      unitPrice: number;
      quantity: number;
      discountAmount: number;
      taxAmount: number;
      taxableAmount: number;
      cgstAmount: number;
      sgstAmount: number;
      igstAmount: number;
      lineTotal: number;
    }>;
  }>;
}

export interface DocumentRefundContext {
  refundId: string;
  refundNumber: string;
  orderId: string;
  sellerOrderId: string | null;
  paymentId: string | null;
  transactionId: string | null;
  customerId: string;
  shopId: string | null;
  sellerId: string | null;
  refundType: string;
  refundChannel: string;
  status: string;
  approvedAmount: number;
  shippingRefundAmount: number;
  currency: string;
  gatewayRefundId: string | null;
  manualPayoutReference: string | null;
  reason: string;
  processedAt: string | null;
  createdAt: string;
  items: Array<{
    orderItemId: string;
    quantity: number;
    amount: number;
  }>;
}

export interface DocumentRepository {
  issueDocumentAtomically(params: IssueDocumentParams): Promise<IssueDocumentResult>;
  findById(documentId: string): Promise<DocumentDTO | null>;
  findByOrderId(orderId: string): Promise<DocumentDTO[]>;
  findActiveSellerInvoice(sellerOrderId: string): Promise<DocumentDTO | null>;
  findEventsByDocumentId(documentId: string): Promise<DocumentEventDTO[]>;
  listDocuments(query: ListDocumentsQuery): Promise<PaginatedDocumentsResult>;
  getGstSummary(params: {
    issuerId?: string;
    sellerId?: string;
    financialYear?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<GstSummaryRow[]>;
  recordEvent(params: {
    documentId: string;
    eventType: DocumentEventType;
    actorId?: string | null;
    actorRole?: string;
    channel?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<string>;
  getOrderContext(orderId: string): Promise<DocumentOrderContext | null>;
  getRefundContext(refundId: string): Promise<DocumentRefundContext | null>;
  getUserEmail(userId: string): Promise<string | null>;
}
