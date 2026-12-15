import {
  DOCUMENT_SERIES_PREFIX,
  DOCUMENT_TITLE_LABELS,
  PLATFORM_ISSUER_UUID,
  type DocumentLineItemDTO,
  type DocumentSnapshot,
} from '../../domain/entities/Document.js';
import { getIndianFinancialYear } from '../../domain/services/IndianGstRegistry.js';
import {
  computeSnapshotContentHash,
  formatInrAmountInWords,
  roundMoney,
} from '../../domain/services/GstCalculator.js';
import type { DocumentRepository, IssueDocumentResult } from '../ports/DocumentRepository.js';
import type { PlatformBillingConfig } from '../dto/DocumentDTO.js';
import {
  buildCustomerParty,
  buildPlatformParty,
  buildPlatformSnapshotMeta,
} from './DocumentHelpers.js';
import { NotFoundError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface IssueOrderSummaryDependencies {
  documentRepository: DocumentRepository;
  platformConfig: PlatformBillingConfig;
}

export const createIssueOrderSummary = ({
  documentRepository,
  platformConfig,
}: IssueOrderSummaryDependencies) => {
  return async (input: {
    orderId: string;
    actorId?: string | null;
    actorRole?: string;
  }): Promise<IssueDocumentResult> => {
    const order = await documentRepository.getOrderContext(input.orderId);
    if (!order) {
      throw new NotFoundError(`Order ${input.orderId} not found`);
    }

    if (order.status === 'payment_failed' || order.paymentStatus === 'failed') {
      throw new ValidationError('Order summary cannot be issued for failed orders');
    }

    const financialYear = getIndianFinancialYear(order.createdAt);
    const packages = order.sellerOrders.map((so) => ({
      sellerOrderNumber: so.sellerOrderNumber,
      shopName: so.shopNameSnapshot,
      sellerGstin: so.sellerGstin,
      subtotal: so.subtotal,
      discountTotal: so.discountTotal,
      shippingTotal: so.shippingTotal,
      taxTotal: roundMoney(so.cgstAmount + so.sgstAmount + so.igstAmount),
      totalAmount: so.totalAmount,
      items: so.items.map((it) => ({
        productName: it.productName,
        hsnCode: it.hsnCode,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
      })),
    }));

    const lineItems: DocumentLineItemDTO[] = [];
    let lineNum = 0;
    let totalTaxable = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    let totalIgst = 0;

    for (const so of order.sellerOrders) {
      for (const it of so.items) {
        lineNum += 1;
        const itemTax = roundMoney(it.cgstAmount + it.sgstAmount + it.igstAmount);
        totalTaxable = roundMoney(totalTaxable + it.taxableAmount);
        totalCgst = roundMoney(totalCgst + it.cgstAmount);
        totalSgst = roundMoney(totalSgst + it.sgstAmount);
        totalIgst = roundMoney(totalIgst + it.igstAmount);

        lineItems.push({
          orderItemId: it.id,
          productId: it.productId,
          lineNumber: lineNum,
          description: `[${so.shopNameSnapshot}] ${it.productName}`,
          sku: it.productSku,
          hsnCode: it.hsnCode,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          discountAmount: it.discountAmount,
          taxableAmount: it.taxableAmount,
          gstRate: it.gstRate,
          cgstAmount: it.cgstAmount,
          sgstAmount: it.sgstAmount,
          igstAmount: it.igstAmount,
          totalTaxAmount: itemTax,
          lineTotal: it.lineTotal,
        });
      }
    }

    const totalTax = roundMoney(totalCgst + totalSgst + totalIgst);

    const snapshot: DocumentSnapshot = {
      documentType: 'order_summary',
      title: DOCUMENT_TITLE_LABELS.order_summary,
      subtitle: 'Consolidated Marketplace Statement — Not a Statutory GST Tax Invoice',
      currency: order.currency || 'INR',
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      orderDate: order.createdAt,
      paymentId: order.payment?.id || null,
      paymentMethod: order.paymentMethod || order.payment?.paymentMethod || 'cod',
      paymentStatus: order.paymentStatus,
      gatewayPaymentId: order.payment?.gatewayPaymentId || null,
      paidAt: order.payment?.paidAt || null,
      issuer: buildPlatformParty(platformConfig),
      platform: buildPlatformSnapshotMeta(platformConfig),
      recipient: buildCustomerParty(order),
      placeOfSupplyState: order.placeOfSupplyState,
      placeOfSupplyCode: order.placeOfSupplyCode,
      isInterState: totalIgst > 0,
      isUtgst: false,
      isGstApplicable: totalTax > 0,
      items: lineItems,
      packages,
      totals: {
        subtotalAmount: order.subtotal,
        discountAmount: order.discountTotal,
        shippingAmount: order.shippingTotal,
        taxableAmount: totalTaxable,
        cgstAmount: totalCgst,
        sgstAmount: totalSgst,
        igstAmount: totalIgst,
        totalTaxAmount: totalTax,
        grandTotalAmount: order.grandTotal,
        amountInWords: formatInrAmountInWords(order.grandTotal),
      },
      notes: [
        'This consolidated summary covers all seller packages in your order. Individual statutory Tax Invoices / Bills of Supply are issued separately by each seller upon dispatch.',
        ...(order.couponCodeSnapshot && (order.couponDiscountTotal ?? 0) > 0
          ? [
              `Applied Coupon: ${order.couponCodeSnapshot} (-INR ${Number(order.couponDiscountTotal).toFixed(2)} allocated across eligible items).`,
            ]
          : []),
      ],
    };

    const contentHash = computeSnapshotContentHash(snapshot);

    return documentRepository.issueDocumentAtomically({
      idempotencyKey: `order_summary:${order.orderId}`,
      documentType: 'order_summary',
      financialYear,
      seriesPrefix: DOCUMENT_SERIES_PREFIX.order_summary,
      issuerType: 'platform',
      issuerId: PLATFORM_ISSUER_UUID,
      issuerName: platformConfig.legalName,
      issuerGstin: platformConfig.gstin,
      issuerStateCode: platformConfig.stateCode,
      recipientUserId: order.userId,
      recipientName: snapshot.recipient.name,
      recipientGstin: order.buyerGstin,
      orderId: order.orderId,
      paymentId: order.payment?.id || null,
      currency: order.currency || 'INR',
      subtotalAmount: order.subtotal,
      discountAmount: order.discountTotal,
      shippingAmount: order.shippingTotal,
      taxableAmount: totalTaxable,
      cgstAmount: totalCgst,
      sgstAmount: totalSgst,
      igstAmount: totalIgst,
      totalTaxAmount: totalTax,
      grandTotalAmount: order.grandTotal,
      placeOfSupplyState: order.placeOfSupplyState,
      placeOfSupplyCode: order.placeOfSupplyCode,
      isInterState: totalIgst > 0,
      isUtgst: false,
      isGstApplicable: totalTax > 0,
      snapshotData: snapshot,
      contentHash,
      lineItems: [],
      actorId: input.actorId,
      actorRole: input.actorRole || 'system',
    });
  };
};

export type IssueOrderSummaryUseCase = ReturnType<typeof createIssueOrderSummary>;
