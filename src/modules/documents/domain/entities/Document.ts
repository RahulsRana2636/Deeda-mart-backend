export type DocumentType =
  | 'order_summary'
  | 'seller_tax_invoice'
  | 'seller_bill_of_supply'
  | 'seller_retail_invoice'
  | 'payment_receipt'
  | 'credit_note'
  | 'refund_receipt'
  | 'platform_commission_invoice';

export type DocumentStatus = 'draft' | 'issued' | 'cancelled' | 'superseded';

export type DocumentIssuerType = 'platform' | 'shop';

export type DocumentEventType =
  | 'issued'
  | 'downloaded'
  | 'emailed'
  | 'email_failed'
  | 'link_verified'
  | 'cancelled'
  | 'superseded'
  | 'credit_note_linked';

export type GstRegistrationType = 'regular' | 'composition' | 'unregistered';

export type ProductTaxCategory = 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';

export const DOCUMENT_SERIES_PREFIX: Record<DocumentType, string> = {
  seller_tax_invoice: 'TI',
  seller_bill_of_supply: 'BS',
  seller_retail_invoice: 'RI',
  order_summary: 'OS',
  payment_receipt: 'PR',
  credit_note: 'CN',
  refund_receipt: 'RR',
  platform_commission_invoice: 'CI',
};

export const DOCUMENT_TITLE_LABELS: Record<DocumentType, string> = {
  seller_tax_invoice: 'TAX INVOICE',
  seller_bill_of_supply: 'BILL OF SUPPLY',
  seller_retail_invoice: 'RETAIL INVOICE',
  order_summary: 'CONSOLIDATED ORDER SUMMARY',
  payment_receipt: 'PAYMENT RECEIPT',
  credit_note: 'GST CREDIT NOTE',
  refund_receipt: 'REFUND RECEIPT',
  platform_commission_invoice: 'TAX INVOICE (PLATFORM SERVICES)',
};

export const PLATFORM_ISSUER_UUID = '00000000-0000-4000-8000-000000000001';

export interface DocumentLineItemDTO {
  id?: string;
  documentId?: string;
  orderItemId?: string | null;
  productId?: string | null;
  lineNumber: number;
  description: string;
  sku?: string | null;
  hsnCode?: string | null;
  variantLabel?: string | null;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  taxableAmount: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  lineTotal: number;
}

export interface DocumentEventDTO {
  id: string;
  documentId: string;
  eventType: DocumentEventType;
  actorId: string | null;
  actorRole: string;
  channel: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface DocumentPartySnapshot {
  name: string;
  legalName?: string | null;
  gstin?: string | null;
  pan?: string | null;
  state?: string | null;
  stateCode?: string | null;
  addressLines: string[];
  phone?: string | null;
  email?: string | null;
  registrationType?: GstRegistrationType | null;
}

export interface DocumentSnapshot {
  documentType: DocumentType;
  title: string;
  subtitle?: string | null;
  documentNumber?: string;
  financialYear?: string;
  issuedAt?: string;
  currency: string;

  // Linked business references
  orderId?: string | null;
  orderNumber?: string | null;
  orderDate?: string | null;
  sellerOrderId?: string | null;
  sellerOrderNumber?: string | null;
  paymentId?: string | null;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  gatewayPaymentId?: string | null;
  paidAt?: string | null;
  refundId?: string | null;
  refundNumber?: string | null;
  gatewayRefundId?: string | null;
  refundReason?: string | null;

  // Parent Invoice link for Credit Notes (Rule 53)
  originalDocumentId?: string | null;
  originalDocumentNumber?: string | null;
  originalDocumentDate?: string | null;

  // Parties & Place of Supply
  issuer: DocumentPartySnapshot;
  platform: {
    legalName: string;
    gstin?: string | null;
    pan?: string | null;
    address?: string | null;
    state?: string | null;
    stateCode?: string | null;
  };
  recipient: DocumentPartySnapshot;
  shippingAddress?: DocumentPartySnapshot | null;

  placeOfSupplyState?: string | null;
  placeOfSupplyCode?: string | null;
  isInterState: boolean;
  isUtgst: boolean;
  isGstApplicable: boolean;
  reverseCharge?: boolean;

  // Breakdown
  items: DocumentLineItemDTO[];
  packages?: Array<{
    sellerOrderNumber: string;
    shopName: string;
    sellerGstin?: string | null;
    documentNumber?: string | null;
    subtotal: number;
    discountTotal: number;
    shippingTotal: number;
    taxTotal: number;
    totalAmount: number;
    items: Array<{
      productName: string;
      hsnCode?: string | null;
      quantity: number;
      unitPrice: number;
      lineTotal: number;
    }>;
  }>;

  totals: {
    subtotalAmount: number;
    discountAmount: number;
    shippingAmount: number;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    totalTaxAmount: number;
    grandTotalAmount: number;
    amountInWords: string;
  };

  tcsSummary?: {
    netTaxableValue: number;
    tcsRatePercent: number;
    tcsCgst: number;
    tcsSgst: number;
    tcsIgst: number;
    tcsTotal: number;
  } | null;

  notes?: string[];
}

export interface DocumentDTO {
  id: string;
  documentNumber: string;
  documentType: DocumentType;
  financialYear: string;
  sequenceNumber: number;
  status: DocumentStatus;
  issuerType: DocumentIssuerType;
  issuerId: string;
  issuerName: string;
  issuerGstin: string | null;
  issuerStateCode: string | null;
  recipientUserId: string;
  recipientName: string;
  recipientGstin: string | null;
  orderId: string | null;
  sellerOrderId: string | null;
  paymentId: string | null;
  transactionId: string | null;
  refundId: string | null;
  parentDocumentId: string | null;
  currency: string;
  subtotalAmount: number;
  discountAmount: number;
  shippingAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  grandTotalAmount: number;
  placeOfSupplyState: string | null;
  placeOfSupplyCode: string | null;
  isInterState: boolean;
  isUtgst: boolean;
  isGstApplicable: boolean;
  snapshotData: DocumentSnapshot;
  contentHash: string;
  issuedAt: string;
  emailSentAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
  lineItems?: DocumentLineItemDTO[];
  events?: DocumentEventDTO[];
  isIdempotentReplay?: boolean;
}
