import {
  DOCUMENT_SERIES_PREFIX,
  DOCUMENT_TITLE_LABELS,
  type DocumentLineItemDTO,
  type DocumentSnapshot,
  type DocumentType,
} from '../../domain/entities/Document.js';
import { getIndianFinancialYear } from '../../domain/services/IndianGstRegistry.js';
import {
  computeLineGstBreakdown,
  computeSection52Tcs,
  computeSnapshotContentHash,
  formatInrAmountInWords,
  resolveSupplyTaxContext,
  roundMoney,
} from '../../domain/services/GstCalculator.js';
import type { DocumentRepository, IssueDocumentResult } from '../ports/DocumentRepository.js';
import type { PlatformBillingConfig } from '../dto/DocumentDTO.js';
import {
  buildCustomerParty,
  buildPlatformSnapshotMeta,
  formatVariantLabel,
} from './DocumentHelpers.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface IssueSellerInvoiceDependencies {
  documentRepository: DocumentRepository;
  platformConfig: PlatformBillingConfig;
}

export const createIssueSellerInvoice = ({
  documentRepository,
  platformConfig,
}: IssueSellerInvoiceDependencies) => {
  return async (input: {
    orderId: string;
    sellerOrderId: string;
    actorId?: string | null;
    actorRole?: string;
  }): Promise<IssueDocumentResult> => {
    const order = await documentRepository.getOrderContext(input.orderId);
    if (!order) {
      throw new NotFoundError(`Order ${input.orderId} not found`);
    }

    const so = order.sellerOrders.find((item) => item.id === input.sellerOrderId);
    if (!so) {
      throw new NotFoundError(`Seller order ${input.sellerOrderId} not found in order ${input.orderId}`);
    }

    if (
      input.actorRole === 'shopkeeper' &&
      input.actorId &&
      so.sellerId !== input.actorId
    ) {
      throw new ForbiddenError('You can only issue invoices for your own shop packages');
    }

    if (['payment_failed', 'cancelled', 'rejected'].includes(so.status)) {
      throw new ValidationError(`Seller invoice cannot be issued for package in status '${so.status}'`);
    }

    if (order.paymentStatus === 'failed' || order.status === 'payment_failed') {
      throw new ValidationError('Seller invoice cannot be issued for failed payment orders');
    }

    const regType = so.sellerRegistrationType || 'unregistered';
    const docType: DocumentType =
      regType === 'regular' && so.sellerGstin
        ? 'seller_tax_invoice'
        : regType === 'composition'
          ? 'seller_bill_of_supply'
          : 'seller_retail_invoice';

    const supplyCtx = resolveSupplyTaxContext({
      sellerStateCode: so.sellerStateCode,
      sellerState: so.sellerState,
      placeOfSupplyState: order.placeOfSupplyState || order.shippingAddressSnapshot?.state,
      placeOfSupplyCode: order.placeOfSupplyCode,
      sellerRegistrationType: regType,
    });

    const lineItems: DocumentLineItemDTO[] = [];
    let sumTaxable = 0;
    let sumCgst = 0;
    let sumSgst = 0;
    let sumIgst = 0;
    let maxItemGstRate = 0;

    so.items.forEach((it, idx) => {
      const netLine = roundMoney(it.unitPrice * it.quantity - it.discountAmount);
      const gst =
        it.taxableAmount > 0 || it.cgstAmount > 0 || it.sgstAmount > 0 || it.igstAmount > 0
          ? {
              effectiveGstRate: it.gstRate,
              taxableAmount: roundMoney(it.taxableAmount),
              cgstAmount: roundMoney(it.cgstAmount),
              sgstAmount: roundMoney(it.sgstAmount),
              igstAmount: roundMoney(it.igstAmount),
              totalTaxAmount: roundMoney(it.cgstAmount + it.sgstAmount + it.igstAmount),
              lineTotal: roundMoney(it.lineTotal),
            }
          : computeLineGstBreakdown({
              netLineAmount: netLine,
              gstRate: it.gstRate,
              isTaxInclusive: it.isTaxInclusive,
              taxCategory: it.taxCategory as any,
              sellerRegistrationType: regType,
              isInterState: supplyCtx.isInterState,
            });

      if (gst.effectiveGstRate > maxItemGstRate) {
        maxItemGstRate = gst.effectiveGstRate;
      }

      sumTaxable = roundMoney(sumTaxable + gst.taxableAmount);
      sumCgst = roundMoney(sumCgst + gst.cgstAmount);
      sumSgst = roundMoney(sumSgst + gst.sgstAmount);
      sumIgst = roundMoney(sumIgst + gst.igstAmount);

      lineItems.push({
        orderItemId: it.id,
        productId: it.productId,
        lineNumber: idx + 1,
        description: it.productName,
        sku: it.productSku,
        hsnCode: it.hsnCode,
        variantLabel: formatVariantLabel(it.selectedVariant),
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        discountAmount: it.discountAmount,
        taxableAmount: gst.taxableAmount,
        gstRate: gst.effectiveGstRate,
        cgstAmount: gst.cgstAmount,
        sgstAmount: gst.sgstAmount,
        igstAmount: gst.igstAmount,
        totalTaxAmount: gst.totalTaxAmount,
        lineTotal: gst.lineTotal,
      });
    });

    // Shipping line item (if this seller order carries shipping fee)
    if (so.shippingTotal > 0) {
      const shippingRate = supplyCtx.isGstApplicable ? (maxItemGstRate > 0 ? maxItemGstRate : 18) : 0;
      const shipGst = computeLineGstBreakdown({
        netLineAmount: so.shippingTotal,
        gstRate: shippingRate,
        isTaxInclusive: true,
        taxCategory: 'taxable',
        sellerRegistrationType: regType,
        isInterState: supplyCtx.isInterState,
      });

      sumTaxable = roundMoney(sumTaxable + shipGst.taxableAmount);
      sumCgst = roundMoney(sumCgst + shipGst.cgstAmount);
      sumSgst = roundMoney(sumSgst + shipGst.sgstAmount);
      sumIgst = roundMoney(sumIgst + shipGst.igstAmount);

      lineItems.push({
        orderItemId: null,
        productId: null,
        lineNumber: lineItems.length + 1,
        description: 'Shipping & Handling Charges',
        sku: 'SHIPPING',
        hsnCode: '996812',
        quantity: 1,
        unitPrice: so.shippingTotal,
        discountAmount: 0,
        taxableAmount: shipGst.taxableAmount,
        gstRate: shipGst.effectiveGstRate,
        cgstAmount: shipGst.cgstAmount,
        sgstAmount: shipGst.sgstAmount,
        igstAmount: shipGst.igstAmount,
        totalTaxAmount: shipGst.totalTaxAmount,
        lineTotal: shipGst.lineTotal,
      });
    }

    const totalTax = roundMoney(sumCgst + sumSgst + sumIgst);
    const financialYear = getIndianFinancialYear();
    const isRegularGst = docType === 'seller_tax_invoice';
    const tcsSummary = computeSection52Tcs({
      taxableValue: sumTaxable,
      isInterState: supplyCtx.isInterState,
      isSellerRegularGst: isRegularGst,
    });

    const subtitle =
      docType === 'seller_bill_of_supply'
        ? 'Composition Taxable Person — Not Eligible to Collect Tax on Supplies (Sec 31(3)(c))'
        : docType === 'seller_retail_invoice'
          ? 'Unregistered Seller Retail Invoice — Non-GST Supply'
          : 'Original for Recipient — Issued u/s 31 of CGST Act, 2017';

    const snapshot: DocumentSnapshot = {
      documentType: docType,
      title: DOCUMENT_TITLE_LABELS[docType],
      subtitle,
      currency: order.currency || 'INR',
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      orderDate: order.createdAt,
      sellerOrderId: so.id,
      sellerOrderNumber: so.sellerOrderNumber,
      paymentId: order.payment?.id || null,
      paymentMethod: order.paymentMethod || order.payment?.paymentMethod || 'cod',
      paymentStatus: order.paymentStatus,
      gatewayPaymentId: order.payment?.gatewayPaymentId || null,
      paidAt: order.payment?.paidAt || null,
      issuer: {
        name: so.shopNameSnapshot,
        legalName: so.sellerLegalName || so.shopNameSnapshot,
        gstin: so.sellerGstin,
        pan: so.sellerPan,
        state: so.sellerState,
        stateCode: supplyCtx.sellerStateCode,
        addressLines: so.sellerAddress ? [so.sellerAddress] : [],
        registrationType: regType,
      },
      platform: buildPlatformSnapshotMeta(platformConfig),
      recipient: buildCustomerParty(order),
      placeOfSupplyState: supplyCtx.posState,
      placeOfSupplyCode: supplyCtx.posStateCode,
      isInterState: supplyCtx.isInterState,
      isUtgst: supplyCtx.isUtgst,
      isGstApplicable: isRegularGst,
      reverseCharge: false,
      items: lineItems,
      totals: {
        subtotalAmount: so.subtotal,
        discountAmount: so.discountTotal,
        shippingAmount: so.shippingTotal,
        taxableAmount: sumTaxable,
        cgstAmount: sumCgst,
        sgstAmount: sumSgst,
        igstAmount: sumIgst,
        totalTaxAmount: totalTax,
        grandTotalAmount: so.totalAmount,
        amountInWords: formatInrAmountInWords(so.totalAmount),
      },
      tcsSummary,
      notes: [
        'Tax is payable on forward charge basis (Reverse Charge: No).',
        'Goods sold are subject to standard seller return policy.',
        ...(order.couponCodeSnapshot && (so.couponDiscountTotal ?? 0) > 0
          ? [
              `Promotional Coupon ${order.couponCodeSnapshot} applied (-INR ${Number(so.couponDiscountTotal).toFixed(2)} allocated on this package).`,
            ]
          : []),
      ],
    };

    const contentHash = computeSnapshotContentHash(snapshot);

    return documentRepository.issueDocumentAtomically({
      idempotencyKey: `seller_invoice:${so.id}`,
      documentType: docType,
      financialYear,
      seriesPrefix: DOCUMENT_SERIES_PREFIX[docType],
      issuerType: 'shop',
      issuerId: so.shopId,
      issuerName: so.sellerLegalName || so.shopNameSnapshot,
      issuerGstin: so.sellerGstin,
      issuerStateCode: supplyCtx.sellerStateCode,
      recipientUserId: order.userId,
      recipientName: snapshot.recipient.name,
      recipientGstin: order.buyerGstin,
      orderId: order.orderId,
      sellerOrderId: so.id,
      paymentId: order.payment?.id || null,
      currency: order.currency || 'INR',
      subtotalAmount: so.subtotal,
      discountAmount: so.discountTotal,
      shippingAmount: so.shippingTotal,
      taxableAmount: sumTaxable,
      cgstAmount: sumCgst,
      sgstAmount: sumSgst,
      igstAmount: sumIgst,
      totalTaxAmount: totalTax,
      grandTotalAmount: so.totalAmount,
      placeOfSupplyState: supplyCtx.posState,
      placeOfSupplyCode: supplyCtx.posStateCode,
      isInterState: supplyCtx.isInterState,
      isUtgst: supplyCtx.isUtgst,
      isGstApplicable: isRegularGst,
      snapshotData: snapshot,
      contentHash,
      lineItems,
      actorId: input.actorId,
      actorRole: input.actorRole || 'system',
    });
  };
};

export type IssueSellerInvoiceUseCase = ReturnType<typeof createIssueSellerInvoice>;
