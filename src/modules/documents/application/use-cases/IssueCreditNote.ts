import {
  DOCUMENT_SERIES_PREFIX,
  DOCUMENT_TITLE_LABELS,
  PLATFORM_ISSUER_UUID,
  type DocumentLineItemDTO,
  type DocumentSnapshot,
} from '../../domain/entities/Document.js';
import { getIndianFinancialYear } from '../../domain/services/IndianGstRegistry.js';
import {
  computeLineGstBreakdown,
  computeSnapshotContentHash,
  formatInrAmountInWords,
  resolveSupplyTaxContext,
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

export interface IssueCreditNoteDependencies {
  documentRepository: DocumentRepository;
  platformConfig: PlatformBillingConfig;
}

/**
 * Issues a statutory GST Credit Note (Section 34 / Rule 53) when a Seller Invoice exists
 * for the refunded seller_order, or a Refund Receipt when the refund occurs pre-invoice.
 */
export const createIssueCreditNote = ({
  documentRepository,
  platformConfig,
}: IssueCreditNoteDependencies) => {
  return async (input: {
    refundId: string;
    actorId?: string | null;
    actorRole?: string;
  }): Promise<IssueDocumentResult[]> => {
    const refund = await documentRepository.getRefundContext(input.refundId);
    if (!refund) {
      throw new NotFoundError(`Refund ${input.refundId} not found`);
    }

    if (refund.status !== 'succeeded') {
      throw new ValidationError(
        `Credit note / refund receipt can only be issued for succeeded refunds (status: ${refund.status})`,
      );
    }

    const order = await documentRepository.getOrderContext(refund.orderId);
    if (!order) {
      throw new NotFoundError(`Order ${refund.orderId} not found for refund ${refund.refundId}`);
    }

    const targetSellerOrders = refund.sellerOrderId
      ? order.sellerOrders.filter((so) => so.id === refund.sellerOrderId)
      : order.sellerOrders;

    const results: IssueDocumentResult[] = [];
    const financialYear = getIndianFinancialYear(refund.processedAt || refund.createdAt);

    // Check which seller orders already have an issued Seller Invoice
    const sellerInvoices = await Promise.all(
      targetSellerOrders.map(async (so) => ({
        so,
        invoice: await documentRepository.findActiveSellerInvoice(so.id),
      })),
    );

    const anyHasSellerInvoice = sellerInvoices.some((entry) => Boolean(entry.invoice));

    if (!anyHasSellerInvoice) {
      // Pre-invoice refund -> issue a single Platform Refund Receipt (RR/...)
      const snapshot: DocumentSnapshot = {
        documentType: 'refund_receipt',
        title: DOCUMENT_TITLE_LABELS.refund_receipt,
        subtitle: 'Pre-Invoice Cancellation / Timeout Refund Confirmation',
        currency: refund.currency || 'INR',
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        orderDate: order.createdAt,
        paymentId: refund.paymentId,
        paymentMethod: order.paymentMethod || refund.refundChannel,
        refundId: refund.refundId,
        refundNumber: refund.refundNumber,
        gatewayRefundId: refund.gatewayRefundId || refund.manualPayoutReference,
        refundReason: refund.reason,
        issuer: buildPlatformParty(platformConfig),
        platform: buildPlatformSnapshotMeta(platformConfig),
        recipient: buildCustomerParty(order),
        placeOfSupplyState: order.placeOfSupplyState,
        placeOfSupplyCode: order.placeOfSupplyCode,
        isInterState: false,
        isUtgst: false,
        isGstApplicable: false,
        items: [],
        totals: {
          subtotalAmount: refund.approvedAmount,
          discountAmount: 0,
          shippingAmount: refund.shippingRefundAmount,
          taxableAmount: refund.approvedAmount,
          cgstAmount: 0,
          sgstAmount: 0,
          igstAmount: 0,
          totalTaxAmount: 0,
          grandTotalAmount: refund.approvedAmount,
          amountInWords: formatInrAmountInWords(refund.approvedAmount),
        },
        notes: [
          'Refund processed prior to seller tax invoice issuance; no GST Credit Note is required under Section 34.',
        ],
      };

      const res = await documentRepository.issueDocumentAtomically({
        idempotencyKey: `refund_receipt:${refund.refundId}`,
        documentType: 'refund_receipt',
        financialYear,
        seriesPrefix: DOCUMENT_SERIES_PREFIX.refund_receipt,
        issuerType: 'platform',
        issuerId: PLATFORM_ISSUER_UUID,
        issuerName: platformConfig.legalName,
        issuerGstin: platformConfig.gstin,
        issuerStateCode: platformConfig.stateCode,
        recipientUserId: order.userId,
        recipientName: snapshot.recipient.name,
        recipientGstin: order.buyerGstin,
        orderId: order.orderId,
        sellerOrderId: refund.sellerOrderId,
        paymentId: refund.paymentId,
        transactionId: refund.transactionId,
        refundId: refund.refundId,
        currency: refund.currency || 'INR',
        subtotalAmount: refund.approvedAmount,
        discountAmount: 0,
        shippingAmount: refund.shippingRefundAmount,
        taxableAmount: refund.approvedAmount,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        totalTaxAmount: 0,
        grandTotalAmount: refund.approvedAmount,
        placeOfSupplyState: order.placeOfSupplyState,
        placeOfSupplyCode: order.placeOfSupplyCode,
        isInterState: false,
        isUtgst: false,
        isGstApplicable: false,
        snapshotData: snapshot,
        contentHash: computeSnapshotContentHash(snapshot),
        lineItems: [],
        actorId: input.actorId,
        actorRole: input.actorRole || 'system',
      });

      results.push(res);
      return results;
    }

    // Post-invoice refund -> issue a statutory Credit Note per invoiced seller_order
    const totalOrderAmount = Math.max(
      1,
      targetSellerOrders.reduce((s, so) => s + so.totalAmount, 0),
    );

    for (const { so, invoice } of sellerInvoices) {
      if (!invoice) continue;

      const soRefundAmount =
        refund.sellerOrderId === so.id
          ? roundMoney(refund.approvedAmount)
          : roundMoney((so.totalAmount / totalOrderAmount) * refund.approvedAmount);

      if (soRefundAmount <= 0) continue;

      const supplyCtx = resolveSupplyTaxContext({
        sellerStateCode: so.sellerStateCode,
        sellerState: so.sellerState,
        placeOfSupplyState: order.placeOfSupplyState || order.shippingAddressSnapshot?.state,
        placeOfSupplyCode: order.placeOfSupplyCode,
        sellerRegistrationType: so.sellerRegistrationType,
      });

      const isGstCreditNote = invoice.documentType === 'seller_tax_invoice';
      const lineItems: DocumentLineItemDTO[] = [];
      let sumTaxable = 0;
      let sumCgst = 0;
      let sumSgst = 0;
      let sumIgst = 0;

      const matchedRefundItems = refund.items.filter((ri) =>
        so.items.some((oi) => oi.id === ri.orderItemId),
      );

      if (matchedRefundItems.length > 0) {
        matchedRefundItems.forEach((ri, idx) => {
          const oi = so.items.find((x) => x.id === ri.orderItemId)!;
          const gst = computeLineGstBreakdown({
            netLineAmount: ri.amount,
            gstRate: isGstCreditNote ? oi.gstRate : 0,
            isTaxInclusive: true,
            taxCategory: oi.taxCategory as any,
            sellerRegistrationType: so.sellerRegistrationType,
            isInterState: supplyCtx.isInterState,
          });
          sumTaxable = roundMoney(sumTaxable + gst.taxableAmount);
          sumCgst = roundMoney(sumCgst + gst.cgstAmount);
          sumSgst = roundMoney(sumSgst + gst.sgstAmount);
          sumIgst = roundMoney(sumIgst + gst.igstAmount);

          lineItems.push({
            orderItemId: oi.id,
            productId: oi.productId,
            lineNumber: idx + 1,
            description: `Return / Refund: ${oi.productName}`,
            sku: oi.productSku,
            hsnCode: oi.hsnCode,
            quantity: ri.quantity,
            unitPrice: roundMoney(ri.amount / ri.quantity),
            discountAmount: 0,
            taxableAmount: gst.taxableAmount,
            gstRate: gst.effectiveGstRate,
            cgstAmount: gst.cgstAmount,
            sgstAmount: gst.sgstAmount,
            igstAmount: gst.igstAmount,
            totalTaxAmount: gst.totalTaxAmount,
            lineTotal: gst.lineTotal,
          });
        });

        const itemsSum = roundMoney(lineItems.reduce((s, l) => s + l.lineTotal, 0));
        const shippingDiff = roundMoney(soRefundAmount - itemsSum);
        if (shippingDiff > 0) {
          const shipGst = computeLineGstBreakdown({
            netLineAmount: shippingDiff,
            gstRate: isGstCreditNote ? 18 : 0,
            isTaxInclusive: true,
            taxCategory: 'taxable',
            sellerRegistrationType: so.sellerRegistrationType,
            isInterState: supplyCtx.isInterState,
          });
          sumTaxable = roundMoney(sumTaxable + shipGst.taxableAmount);
          sumCgst = roundMoney(sumCgst + shipGst.cgstAmount);
          sumSgst = roundMoney(sumSgst + shipGst.sgstAmount);
          sumIgst = roundMoney(sumIgst + shipGst.igstAmount);

          lineItems.push({
            lineNumber: lineItems.length + 1,
            description: 'Shipping Fee Refund Adjustment',
            sku: 'SHIPPING',
            hsnCode: '996812',
            quantity: 1,
            unitPrice: shippingDiff,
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
      } else {
        // Proportional adjustment across invoice tax totals
        const ratio = Math.min(1, soRefundAmount / Math.max(1, invoice.grandTotalAmount));
        const avgRate =
          isGstCreditNote && invoice.taxableAmount > 0
            ? roundMoney((invoice.totalTaxAmount / invoice.taxableAmount) * 100)
            : 0;
        const propTaxable = roundMoney(invoice.taxableAmount * ratio);
        const propCgst = roundMoney(invoice.cgstAmount * ratio);
        const propSgst = roundMoney(invoice.sgstAmount * ratio);
        const propIgst = roundMoney(invoice.igstAmount * ratio);
        const adjTaxable = roundMoney(soRefundAmount - propCgst - propSgst - propIgst);

        sumTaxable = isGstCreditNote ? adjTaxable : soRefundAmount;
        sumCgst = propCgst;
        sumSgst = propSgst;
        sumIgst = propIgst;

        lineItems.push({
          lineNumber: 1,
          description: `Refund Credit against Invoice ${invoice.documentNumber}`,
          hsnCode: so.items[0]?.hsnCode || null,
          quantity: 1,
          unitPrice: soRefundAmount,
          discountAmount: 0,
          taxableAmount: sumTaxable,
          gstRate: avgRate > 0 ? avgRate : 0,
          cgstAmount: sumCgst,
          sgstAmount: sumSgst,
          igstAmount: sumIgst,
          totalTaxAmount: roundMoney(sumCgst + sumSgst + sumIgst),
          lineTotal: soRefundAmount,
        });
      }

      const totalTax = roundMoney(sumCgst + sumSgst + sumIgst);

      const snapshot: DocumentSnapshot = {
        documentType: 'credit_note',
        title: DOCUMENT_TITLE_LABELS.credit_note,
        subtitle: 'Issued under Section 34 & Rule 53 of CGST Rules, 2017',
        currency: refund.currency || 'INR',
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        orderDate: order.createdAt,
        sellerOrderId: so.id,
        sellerOrderNumber: so.sellerOrderNumber,
        paymentId: refund.paymentId,
        refundId: refund.refundId,
        refundNumber: refund.refundNumber,
        gatewayRefundId: refund.gatewayRefundId || refund.manualPayoutReference,
        refundReason: refund.reason,
        originalDocumentId: invoice.id,
        originalDocumentNumber: invoice.documentNumber,
        originalDocumentDate: invoice.issuedAt,
        issuer: {
          name: so.shopNameSnapshot,
          legalName: so.sellerLegalName || so.shopNameSnapshot,
          gstin: so.sellerGstin,
          pan: so.sellerPan,
          state: so.sellerState,
          stateCode: supplyCtx.sellerStateCode,
          addressLines: so.sellerAddress ? [so.sellerAddress] : [],
          registrationType: so.sellerRegistrationType,
        },
        platform: buildPlatformSnapshotMeta(platformConfig),
        recipient: buildCustomerParty(order),
        placeOfSupplyState: supplyCtx.posState,
        placeOfSupplyCode: supplyCtx.posStateCode,
        isInterState: supplyCtx.isInterState,
        isUtgst: supplyCtx.isUtgst,
        isGstApplicable: isGstCreditNote,
        items: lineItems,
        totals: {
          subtotalAmount: soRefundAmount,
          discountAmount: 0,
          shippingAmount: 0,
          taxableAmount: sumTaxable,
          cgstAmount: sumCgst,
          sgstAmount: sumSgst,
          igstAmount: sumIgst,
          totalTaxAmount: totalTax,
          grandTotalAmount: soRefundAmount,
          amountInWords: formatInrAmountInWords(soRefundAmount),
        },
        notes: [
          `Credit Note linked to original Tax Document ${invoice.documentNumber} dated ${invoice.issuedAt.slice(0, 10)}.`,
          `Refund Reference: ${refund.refundNumber}${refund.gatewayRefundId ? ` (${refund.gatewayRefundId})` : ''}.`,
        ],
      };

      const res = await documentRepository.issueDocumentAtomically({
        idempotencyKey: `credit_note:${refund.refundId}:${so.id}`,
        documentType: 'credit_note',
        financialYear,
        seriesPrefix: DOCUMENT_SERIES_PREFIX.credit_note,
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
        paymentId: refund.paymentId,
        transactionId: refund.transactionId,
        refundId: refund.refundId,
        parentDocumentId: invoice.id,
        currency: refund.currency || 'INR',
        subtotalAmount: soRefundAmount,
        discountAmount: 0,
        shippingAmount: 0,
        taxableAmount: sumTaxable,
        cgstAmount: sumCgst,
        sgstAmount: sumSgst,
        igstAmount: sumIgst,
        totalTaxAmount: totalTax,
        grandTotalAmount: soRefundAmount,
        placeOfSupplyState: supplyCtx.posState,
        placeOfSupplyCode: supplyCtx.posStateCode,
        isInterState: supplyCtx.isInterState,
        isUtgst: supplyCtx.isUtgst,
        isGstApplicable: isGstCreditNote,
        snapshotData: snapshot,
        contentHash: computeSnapshotContentHash(snapshot),
        lineItems,
        actorId: input.actorId,
        actorRole: input.actorRole || 'system',
      });

      results.push(res);
    }

    return results;
  };
};

export type IssueCreditNoteUseCase = ReturnType<typeof createIssueCreditNote>;
