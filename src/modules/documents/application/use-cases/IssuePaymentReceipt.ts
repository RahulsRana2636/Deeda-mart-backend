import {
  DOCUMENT_SERIES_PREFIX,
  DOCUMENT_TITLE_LABELS,
  PLATFORM_ISSUER_UUID,
  type DocumentSnapshot,
} from '../../domain/entities/Document.js';
import { getIndianFinancialYear } from '../../domain/services/IndianGstRegistry.js';
import {
  computeSnapshotContentHash,
  formatInrAmountInWords,
} from '../../domain/services/GstCalculator.js';
import type { DocumentRepository, IssueDocumentResult } from '../ports/DocumentRepository.js';
import type { PlatformBillingConfig } from '../dto/DocumentDTO.js';
import {
  buildCustomerParty,
  buildPlatformParty,
  buildPlatformSnapshotMeta,
} from './DocumentHelpers.js';
import { NotFoundError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface IssuePaymentReceiptDependencies {
  documentRepository: DocumentRepository;
  platformConfig: PlatformBillingConfig;
}

export const createIssuePaymentReceipt = ({
  documentRepository,
  platformConfig,
}: IssuePaymentReceiptDependencies) => {
  return async (input: {
    orderId: string;
    paymentId?: string | null;
    transactionId?: string | null;
    gatewayPaymentId?: string | null;
    amount?: number;
    paymentMethod?: string | null;
    paidAt?: string | null;
    actorId?: string | null;
    actorRole?: string;
  }): Promise<IssueDocumentResult> => {
    const order = await documentRepository.getOrderContext(input.orderId);
    if (!order) {
      throw new NotFoundError(`Order ${input.orderId} not found`);
    }

    const effectivePaymentId = input.paymentId || order.payment?.id || null;
    const effectiveTxnId = input.transactionId || order.payment?.transactionId || null;
    const effectiveGatewayPaymentId =
      input.gatewayPaymentId || order.payment?.gatewayPaymentId || null;
    const effectiveMethod =
      input.paymentMethod || order.payment?.paymentMethod || order.paymentMethod || 'cod';
    const effectiveAmount = input.amount ?? order.payment?.amount ?? order.grandTotal;
    const effectivePaidAt = input.paidAt || order.payment?.paidAt || new Date().toISOString();

    const isPaidOnline = order.paymentStatus === 'paid' || order.paymentStatus === 'partially_refunded' || order.paymentStatus === 'refunded';
    const isCodDelivered = effectiveMethod === 'cod' && order.status === 'delivered';

    if (!isPaidOnline && !isCodDelivered) {
      throw new ValidationError('Payment receipt can only be issued after payment capture or COD delivery');
    }

    const financialYear = getIndianFinancialYear(effectivePaidAt);

    const snapshot: DocumentSnapshot = {
      documentType: 'payment_receipt',
      title: DOCUMENT_TITLE_LABELS.payment_receipt,
      subtitle: 'Official Confirmation of Payment Received',
      currency: order.currency || 'INR',
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      orderDate: order.createdAt,
      paymentId: effectivePaymentId,
      paymentMethod: effectiveMethod,
      paymentStatus: 'paid',
      gatewayPaymentId: effectiveGatewayPaymentId,
      paidAt: effectivePaidAt,
      issuer: buildPlatformParty(platformConfig),
      platform: buildPlatformSnapshotMeta(platformConfig),
      recipient: buildCustomerParty(order),
      placeOfSupplyState: order.placeOfSupplyState,
      placeOfSupplyCode: order.placeOfSupplyCode,
      isInterState: false,
      isUtgst: false,
      isGstApplicable: false,
      items: [],
      packages: order.sellerOrders.map((so) => ({
        sellerOrderNumber: so.sellerOrderNumber,
        shopName: so.shopNameSnapshot,
        sellerGstin: so.sellerGstin,
        subtotal: so.subtotal,
        discountTotal: so.discountTotal,
        shippingTotal: so.shippingTotal,
        taxTotal: 0,
        totalAmount: so.totalAmount,
        items: so.items.map((it) => ({
          productName: it.productName,
          hsnCode: it.hsnCode,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          lineTotal: it.lineTotal,
        })),
      })),
      totals: {
        subtotalAmount: effectiveAmount,
        discountAmount: 0,
        shippingAmount: 0,
        taxableAmount: effectiveAmount,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        totalTaxAmount: 0,
        grandTotalAmount: effectiveAmount,
        amountInWords: formatInrAmountInWords(effectiveAmount),
      },
      notes: [
        `Payment collected by ${platformConfig.legalName} on behalf of marketplace seller(s).`,
        effectiveGatewayPaymentId
          ? `Gateway Transaction Reference: ${effectiveGatewayPaymentId}`
          : 'Settled via Cash on Delivery.',
      ],
    };

    const contentHash = computeSnapshotContentHash(snapshot);
    const idempotencyKey = effectivePaymentId
      ? `payment_receipt:${effectivePaymentId}:${effectiveTxnId || 'default'}`
      : `payment_receipt:cod:${order.orderId}`;

    return documentRepository.issueDocumentAtomically({
      idempotencyKey,
      documentType: 'payment_receipt',
      financialYear,
      seriesPrefix: DOCUMENT_SERIES_PREFIX.payment_receipt,
      issuerType: 'platform',
      issuerId: PLATFORM_ISSUER_UUID,
      issuerName: platformConfig.legalName,
      issuerGstin: platformConfig.gstin,
      issuerStateCode: platformConfig.stateCode,
      recipientUserId: order.userId,
      recipientName: snapshot.recipient.name,
      recipientGstin: order.buyerGstin,
      orderId: order.orderId,
      paymentId: effectivePaymentId,
      transactionId: effectiveTxnId,
      currency: order.currency || 'INR',
      subtotalAmount: effectiveAmount,
      discountAmount: 0,
      shippingAmount: 0,
      taxableAmount: effectiveAmount,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      totalTaxAmount: 0,
      grandTotalAmount: effectiveAmount,
      placeOfSupplyState: order.placeOfSupplyState,
      placeOfSupplyCode: order.placeOfSupplyCode,
      isInterState: false,
      isUtgst: false,
      isGstApplicable: false,
      snapshotData: snapshot,
      contentHash,
      lineItems: [],
      actorId: input.actorId,
      actorRole: input.actorRole || 'system',
    });
  };
};

export type IssuePaymentReceiptUseCase = ReturnType<typeof createIssuePaymentReceipt>;
