import type { OrderRepository } from '../ports/OrderRepository.js';
import type { DocumentRepository } from '../../../documents/application/ports/DocumentRepository.js';
import type { DocumentPdfPort } from '../../../documents/application/ports/DocumentPdfPort.js';
import { OrderMapper } from '../../infrastructure/mappers/OrderMapper.js';
import { InvoiceService, type OrderInvoiceDTO } from '../services/InvoiceService.js';
import {
  ValidationError,
  UnauthorizedError,
  NotFoundError,
  ForbiddenError,
} from '../../../../shared/errors/DomainErrors.js';

export type InvoiceFormat = 'pdf' | 'html' | 'json';

export interface GetOrderInvoiceInput {
  orderId: string;
  format?: InvoiceFormat;
  requestingUser: {
    id: string;
    role: string;
  };
}

export interface GetOrderInvoiceOutput {
  invoice: OrderInvoiceDTO;
  pdfBuffer?: Buffer;
  htmlContent?: string;
}

export interface GetOrderInvoiceDependencies {
  orderRepository: OrderRepository;
  documentRepository?: DocumentRepository;
  documentPdfService?: DocumentPdfPort;
}

export type GetOrderInvoiceUseCase = (input: GetOrderInvoiceInput) => Promise<GetOrderInvoiceOutput>;

export const createGetOrderInvoice = ({
  orderRepository,
  documentRepository,
  documentPdfService,
}: GetOrderInvoiceDependencies): GetOrderInvoiceUseCase => {
  return async (input: GetOrderInvoiceInput): Promise<GetOrderInvoiceOutput> => {
    if (!input.requestingUser || !input.requestingUser.id) {
      throw new UnauthorizedError('Authentication required to download order invoice');
    }

    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required');
    }

    const trimmedOrderId = input.orderId.trim();
    const order = await orderRepository.findById(trimmedOrderId);
    if (!order) {
      throw new NotFoundError(`Order with ID ${trimmedOrderId} not found`);
    }

    const { id: userId, role } = input.requestingUser;
    if (role !== 'admin' && (order as any).userId && (order as any).userId !== userId) {
      throw new ForbiddenError('Access denied: You can only download invoices for your own orders');
    }

    if (order.status === 'payment_failed' || order.paymentStatus === 'failed') {
      throw new ValidationError('Invoice is not available for failed orders');
    }

    const sanitizedOrder = OrderMapper.sanitizeForCustomer(order);
    const invoice = InvoiceService.buildInvoiceData(sanitizedOrder);
    const format: InvoiceFormat = input.format || 'pdf';

    // If Phase 9 persisted documents exist for this order, use the authoritative statutory PDF/HTML
    if (documentRepository && documentPdfService) {
      const persistedDocs = await documentRepository.findByOrderId(trimmedOrderId).catch(() => []);
      const sellerInvoices = persistedDocs.filter(
        (d) =>
          d.status === 'issued' &&
          (d.documentType === 'seller_tax_invoice' ||
            d.documentType === 'seller_bill_of_supply' ||
            d.documentType === 'seller_retail_invoice'),
      );
      const preferredDoc =
        sellerInvoices.length === 1
          ? sellerInvoices[0]
          : persistedDocs.find((d) => d.status === 'issued' && d.documentType === 'order_summary') ||
            sellerInvoices[0];

      if (preferredDoc) {
        invoice.invoiceNumber = preferredDoc.documentNumber;
        if (format === 'json') return { invoice };
        if (format === 'html') {
          return { invoice, htmlContent: documentPdfService.renderHtml(preferredDoc) };
        }
        return { invoice, pdfBuffer: documentPdfService.renderPdf(preferredDoc) };
      }
    }

    if (format === 'json') {
      return { invoice };
    }

    if (format === 'html') {
      return {
        invoice,
        htmlContent: InvoiceService.renderHtml(invoice),
      };
    }

    return {
      invoice,
      pdfBuffer: InvoiceService.renderPdf(invoice),
    };
  };
};
