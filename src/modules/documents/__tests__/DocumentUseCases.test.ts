import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  DocumentOrderContext,
  DocumentRefundContext,
  DocumentRepository,
  IssueDocumentParams,
} from '../application/ports/DocumentRepository.js';
import type { DocumentDTO, DocumentEventDTO } from '../domain/entities/Document.js';
import type { PlatformBillingConfig } from '../application/dto/DocumentDTO.js';
import { createIssueOrderSummary } from '../application/use-cases/IssueOrderSummary.js';
import { createIssueSellerInvoice } from '../application/use-cases/IssueSellerInvoice.js';
import { createIssuePaymentReceipt } from '../application/use-cases/IssuePaymentReceipt.js';
import { createIssueCreditNote } from '../application/use-cases/IssueCreditNote.js';
import { createDownloadDocument } from '../application/use-cases/DownloadDocument.js';
import { createDocumentPdfService } from '../infrastructure/pdf/DocumentPdfService.js';
import { createDocumentTokenService } from '../infrastructure/security/DocumentTokenService.js';
import { createDocumentEventCoordinator } from '../application/services/DocumentEventCoordinator.js';
import { ForbiddenError } from '../../../shared/errors/DomainErrors.js';

function createInMemoryDocRepo(
  orderCtx: DocumentOrderContext,
  refundCtx?: DocumentRefundContext,
): { repo: DocumentRepository; docs: Map<string, DocumentDTO>; events: DocumentEventDTO[] } {
  const docs = new Map<string, DocumentDTO>();
  const events: DocumentEventDTO[] = [];
  const counters = new Map<string, number>();

  const repo: DocumentRepository = {
    async issueDocumentAtomically(params: IssueDocumentParams) {
      for (const existing of docs.values()) {
        if (
          existing.snapshotData &&
          (existing as any)._idemKey === params.idempotencyKey
        ) {
          return {
            id: existing.id,
            documentNumber: existing.documentNumber,
            documentType: existing.documentType,
            status: existing.status,
            issuedAt: existing.issuedAt,
            isIdempotentReplay: true,
          };
        }
      }

      const seqKey = `${params.issuerId}:${params.documentType}:${params.financialYear}`;
      const nextSeq = (counters.get(seqKey) || 0) + 1;
      counters.set(seqKey, nextSeq);
      const docNumber = `${params.seriesPrefix}/${params.financialYear}/${String(nextSeq).padStart(6, '0')}`;
      const id = `doc-${docs.size + 1}`;
      const now = new Date().toISOString();

      const dto: DocumentDTO = {
        id,
        documentNumber: docNumber,
        documentType: params.documentType,
        financialYear: params.financialYear,
        sequenceNumber: nextSeq,
        status: 'issued',
        issuerType: params.issuerType,
        issuerId: params.issuerId,
        issuerName: params.issuerName,
        issuerGstin: params.issuerGstin || null,
        issuerStateCode: params.issuerStateCode || null,
        recipientUserId: params.recipientUserId,
        recipientName: params.recipientName,
        recipientGstin: params.recipientGstin || null,
        orderId: params.orderId || null,
        sellerOrderId: params.sellerOrderId || null,
        paymentId: params.paymentId || null,
        transactionId: params.transactionId || null,
        refundId: params.refundId || null,
        parentDocumentId: params.parentDocumentId || null,
        currency: params.currency || 'INR',
        subtotalAmount: params.subtotalAmount,
        discountAmount: params.discountAmount,
        shippingAmount: params.shippingAmount,
        taxableAmount: params.taxableAmount,
        cgstAmount: params.cgstAmount,
        sgstAmount: params.sgstAmount,
        igstAmount: params.igstAmount,
        totalTaxAmount: params.totalTaxAmount,
        grandTotalAmount: params.grandTotalAmount,
        placeOfSupplyState: params.placeOfSupplyState || null,
        placeOfSupplyCode: params.placeOfSupplyCode || null,
        isInterState: params.isInterState,
        isUtgst: params.isUtgst,
        isGstApplicable: params.isGstApplicable,
        snapshotData: { ...params.snapshotData, documentNumber: docNumber, issuedAt: now },
        contentHash: params.contentHash,
        issuedAt: now,
        emailSentAt: null,
        cancelledAt: null,
        cancellationReason: null,
        createdAt: now,
        updatedAt: now,
        lineItems: params.lineItems,
      };
      (dto as any)._idemKey = params.idempotencyKey;
      docs.set(id, dto);

      events.push({
        id: `ev-${events.length + 1}`,
        documentId: id,
        eventType: 'issued',
        actorId: params.actorId || null,
        actorRole: params.actorRole || 'system',
        channel: 'system',
        metadata: {},
        createdAt: now,
      });

      return {
        id,
        documentNumber: docNumber,
        documentType: params.documentType,
        status: 'issued',
        issuedAt: now,
        isIdempotentReplay: false,
      };
    },
    async findById(id) {
      return docs.get(id) || null;
    },
    async findByOrderId(orderId) {
      return Array.from(docs.values()).filter((d) => d.orderId === orderId);
    },
    async findActiveSellerInvoice(sellerOrderId) {
      return (
        Array.from(docs.values()).find(
          (d) =>
            d.sellerOrderId === sellerOrderId &&
            d.status === 'issued' &&
            ['seller_tax_invoice', 'seller_bill_of_supply', 'seller_retail_invoice'].includes(
              d.documentType,
            ),
        ) || null
      );
    },
    async findEventsByDocumentId(id) {
      return events.filter((e) => e.documentId === id);
    },
    async listDocuments() {
      const list = Array.from(docs.values());
      return { documents: list, total: list.length, page: 1, limit: 15, totalPages: 1 };
    },
    async getGstSummary() {
      return [];
    },
    async recordEvent(p) {
      events.push({
        id: `ev-${events.length + 1}`,
        documentId: p.documentId,
        eventType: p.eventType,
        actorId: p.actorId || null,
        actorRole: p.actorRole || 'system',
        channel: p.channel || 'api',
        metadata: p.metadata || {},
        createdAt: new Date().toISOString(),
      });
      return `ev-${events.length}`;
    },
    async getOrderContext(orderId) {
      return orderCtx.orderId === orderId ? orderCtx : null;
    },
    async getRefundContext(refundId) {
      return refundCtx && refundCtx.refundId === refundId ? refundCtx : null;
    },
    async getUserEmail() {
      return 'buyer@example.com';
    },
  };

  return { repo, docs, events };
}

describe('Phase 9 Multi-Seller Document Lifecycle & Credit Notes', () => {
  const platformConfig: PlatformBillingConfig = {
    legalName: 'Deeda-Mart Marketplace Pvt. Ltd.',
    gstin: '03AABCD1234E1Z5',
    pan: 'AABCD1234E',
    state: 'Punjab',
    stateCode: '03',
    registeredAddress: 'SAS Nagar, Punjab',
    frontendUrl: 'http://localhost:3000',
    backendUrl: 'http://localhost:5000',
  };

  const baseOrder: DocumentOrderContext = {
    orderId: 'ord-multi-1',
    orderNumber: 'ORD-20261207-MULTI1',
    userId: 'cust-1',
    status: 'placed',
    paymentStatus: 'paid',
    paymentMethod: 'upi',
    currency: 'INR',
    subtotal: 2180,
    discountTotal: 0,
    shippingTotal: 50,
    taxTotal: 0,
    grandTotal: 2230,
    customerName: 'Aarav Sharma',
    customerPhone: '9876543210',
    customerEmail: 'aarav@example.com',
    buyerGstin: '07AABCU9603R1ZM',
    buyerBusinessName: 'Sharma Enterprises',
    placeOfSupplyState: 'Delhi',
    placeOfSupplyCode: '07',
    shippingAddressSnapshot: {
      recipientName: 'Aarav Sharma',
      phone: '9876543210',
      houseBuilding: '12 Connaught Place',
      city: 'New Delhi',
      state: 'Delhi',
      postalCode: '110001',
      country: 'India',
    },
    createdAt: '2026-12-07T10:00:00Z',
    payment: {
      id: 'pay-1',
      gateway: 'razorpay',
      gatewayOrderId: 'order_rzp_1',
      gatewayPaymentId: 'pay_rzp_1',
      paymentMethod: 'upi',
      amount: 2230,
      currency: 'INR',
      status: 'paid',
      paidAt: '2026-12-07T10:01:00Z',
      transactionId: 'tx-1',
    },
    sellerOrders: [
      {
        id: 'so-regular',
        sellerOrderNumber: 'ORD-20261207-MULTI1-S01',
        shopId: 'shop-reg',
        sellerId: 'seller-1',
        shopNameSnapshot: 'Punjab Electronics',
        sellerLegalName: 'Punjab Electronics LLP',
        sellerGstin: '03AABCP1111A1Z1', // Punjab -> Delhi = Inter-state IGST
        sellerPan: 'AABCP1111A',
        sellerState: 'Punjab',
        sellerStateCode: '03',
        sellerAddress: 'Sector 17, Chandigarh Road, Mohali',
        sellerRegistrationType: 'regular',
        status: 'shipped',
        subtotal: 1180,
        discountTotal: 0,
        shippingTotal: 50,
        taxTotal: 0,
        taxableAmount: 1000,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 180,
        totalAmount: 1230,
        commissionRateBps: 1000,
        commissionAmount: 123,
        items: [
          {
            id: 'oi-1',
            productId: 'prod-1',
            productName: 'Bluetooth Speaker',
            productSku: 'SPK-1',
            hsnCode: '85182100',
            gstRate: 18,
            taxCategory: 'taxable',
            isTaxInclusive: true,
            selectedVariant: { color: 'Black' },
            unitPrice: 1180,
            quantity: 1,
            discountAmount: 0,
            taxAmount: 0,
            taxableAmount: 1000,
            cgstAmount: 0,
            sgstAmount: 0,
            igstAmount: 180,
            lineTotal: 1180,
          },
        ],
      },
      {
        id: 'so-comp',
        sellerOrderNumber: 'ORD-20261207-MULTI1-S02',
        shopId: 'shop-comp',
        sellerId: 'seller-2',
        shopNameSnapshot: 'Delhi Books Depot',
        sellerLegalName: 'Delhi Books Depot',
        sellerGstin: '07AABCD2222B1Z2',
        sellerPan: 'AABCD2222B',
        sellerState: 'Delhi',
        sellerStateCode: '07',
        sellerAddress: 'Daryaganj, New Delhi',
        sellerRegistrationType: 'composition',
        status: 'shipped',
        subtotal: 1000,
        discountTotal: 0,
        shippingTotal: 0,
        taxTotal: 0,
        taxableAmount: 1000,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        totalAmount: 1000,
        commissionRateBps: 1000,
        commissionAmount: 100,
        items: [
          {
            id: 'oi-2',
            productId: 'prod-2',
            productName: 'Stationery Pack',
            productSku: 'STN-2',
            hsnCode: '4820',
            gstRate: 12,
            taxCategory: 'taxable',
            isTaxInclusive: true,
            selectedVariant: {},
            unitPrice: 1000,
            quantity: 1,
            discountAmount: 0,
            taxAmount: 0,
            taxableAmount: 1000,
            cgstAmount: 0,
            sgstAmount: 0,
            igstAmount: 0,
            lineTotal: 1000,
          },
        ],
      },
    ],
  };

  it('issues separate Tax Invoice & Bill of Supply for multi-seller order, Payment Receipt, Credit Note, and PDFs', async () => {
    const refundCtx: DocumentRefundContext = {
      refundId: 'ref-1',
      refundNumber: 'RF-20261207-001',
      orderId: 'ord-multi-1',
      sellerOrderId: 'so-regular',
      paymentId: 'pay-1',
      transactionId: 'tx-refund-1',
      customerId: 'cust-1',
      shopId: 'shop-reg',
      sellerId: 'seller-1',
      refundType: 'return_full',
      refundChannel: 'razorpay_original',
      status: 'succeeded',
      approvedAmount: 1180,
      shippingRefundAmount: 0,
      currency: 'INR',
      gatewayRefundId: 'rfnd_rzp_1',
      manualPayoutReference: null,
      reason: 'Defective item returned',
      processedAt: '2026-12-07T12:00:00Z',
      createdAt: '2026-12-07T12:00:00Z',
      items: [{ orderItemId: 'oi-1', quantity: 1, amount: 1180 }],
    };

    const { repo, docs, events } = createInMemoryDocRepo(baseOrder, refundCtx);
    const pdfSvc = createDocumentPdfService();
    const tokenSvc = createDocumentTokenService({ secret: 'super_secret_test_key_123456' });

    const issueSummary = createIssueOrderSummary({ documentRepository: repo, platformConfig });
    const issueSellerInv = createIssueSellerInvoice({ documentRepository: repo, platformConfig });
    const issueReceipt = createIssuePaymentReceipt({ documentRepository: repo, platformConfig });
    const issueCn = createIssueCreditNote({ documentRepository: repo, platformConfig });

    const summaryRes = await issueSummary({ orderId: 'ord-multi-1' });
    assert.ok(summaryRes.documentNumber.startsWith('OS/2627/'));
    assert.ok(summaryRes.documentNumber.length <= 16);

    const regInvRes = await issueSellerInv({ orderId: 'ord-multi-1', sellerOrderId: 'so-regular' });
    assert.ok(regInvRes.documentNumber.startsWith('TI/2627/'));
    const regInv = docs.get(regInvRes.id)!;
    assert.equal(regInv.isInterState, true);
    assert.equal(regInv.igstAmount > 180, true); // includes shipping GST
    assert.equal(regInv.grandTotalAmount, 1230);

    // Composition seller receives Bill of Supply (BS/...) with 0 GST
    const compInvRes = await issueSellerInv({ orderId: 'ord-multi-1', sellerOrderId: 'so-comp' });
    assert.ok(compInvRes.documentNumber.startsWith('BS/2627/'));
    const compInv = docs.get(compInvRes.id)!;
    assert.equal(compInv.totalTaxAmount, 0);
    assert.equal(compInv.isGstApplicable, false);

    // Idempotent replay does not allocate new sequence number
    const replayRes = await issueSellerInv({ orderId: 'ord-multi-1', sellerOrderId: 'so-regular' });
    assert.equal(replayRes.isIdempotentReplay, true);
    assert.equal(replayRes.documentNumber, regInvRes.documentNumber);

    const receiptRes = await issueReceipt({ orderId: 'ord-multi-1' });
    assert.ok(receiptRes.documentNumber.startsWith('PR/2627/'));

    // Credit Note against regular seller invoice
    const cnList = await issueCn({ refundId: 'ref-1' });
    assert.equal(cnList.length, 1);
    assert.ok(cnList[0].documentNumber.startsWith('CN/2627/'));
    const cnDoc = docs.get(cnList[0].id)!;
    assert.equal(cnDoc.parentDocumentId, regInv.id);
    assert.equal(cnDoc.taxableAmount, 1000);
    assert.equal(cnDoc.igstAmount, 180);

    // PDF rendering & signed link download authorization
    const downloadDoc = createDownloadDocument({
      documentRepository: repo,
      documentPdfService: pdfSvc,
      documentTokenService: tokenSvc,
      getSellerShopIdsByOwner: async (ownerId) => (ownerId === 'seller-1' ? ['shop-reg'] : []),
    });

    const pdfOut = await downloadDoc({
      documentId: cnDoc.id,
      format: 'pdf',
      requestingUser: { id: 'cust-1', role: 'user' },
    });
    assert.ok(pdfOut.pdfBuffer!.subarray(0, 8).toString('utf8').startsWith('%PDF-1.4'));
    assert.ok(pdfOut.pdfBuffer!.toString('utf8').includes('%%EOF'));

    // Unrelated user cannot download
    await assert.rejects(
      () =>
        downloadDoc({
          documentId: cnDoc.id,
          format: 'pdf',
          requestingUser: { id: 'stranger', role: 'user' },
        }),
      ForbiddenError,
    );

    // Signed token download works & logs link_verified event
    const signedToken = tokenSvc.createDownloadToken({
      documentId: regInv.id,
      recipientUserId: 'cust-1',
    });
    const tokenOut = await downloadDoc({ token: signedToken, format: 'html' });
    assert.ok(tokenOut.htmlContent?.includes(regInv.documentNumber));
    assert.ok(events.some((e) => e.documentId === regInv.id && e.eventType === 'link_verified'));

    // Attachment resolver generates PDF buffer for email retries
    const coordinator = createDocumentEventCoordinator({
      documentRepository: repo,
      documentPdfService: pdfSvc,
      documentTokenService: tokenSvc,
      issueOrderSummary: issueSummary,
      issueSellerInvoice: issueSellerInv,
      issuePaymentReceipt: issueReceipt,
      issueCreditNote: issueCn,
      sendNotificationEmail: async () => ({ emailLogId: 'e1', status: 'sent', messageId: 'm1' }),
      frontendUrl: 'http://localhost:3000',
      backendPublicUrl: 'http://localhost:5000',
    });
    const resolver = coordinator.createAttachmentResolver();
    const attachments = await resolver({ documentId: regInv.id, attachPdf: true });
    assert.equal(attachments.length, 1);
    assert.equal(attachments[0].contentType, 'application/pdf');
    assert.ok(attachments[0].content.subarray(0, 8).toString('utf8').startsWith('%PDF-1.4'));
  });
});
