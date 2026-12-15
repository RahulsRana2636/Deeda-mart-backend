import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { ListDocumentsUseCase } from '../../../application/use-cases/ListDocuments.js';
import type { GetDocumentByIdUseCase } from '../../../application/use-cases/GetDocumentById.js';
import type { GetOrderDocumentsUseCase } from '../../../application/use-cases/GetOrderDocuments.js';
import type { DownloadDocumentUseCase } from '../../../application/use-cases/DownloadDocument.js';
import type { IssueSellerInvoiceUseCase } from '../../../application/use-cases/IssueSellerInvoice.js';
import type { IssueOrderSummaryUseCase } from '../../../application/use-cases/IssueOrderSummary.js';
import type { ResendDocumentEmailUseCase } from '../../../application/use-cases/ResendDocumentEmail.js';
import type { GetGstSummaryUseCase } from '../../../application/use-cases/GetGstSummary.js';
import { DOCUMENT_TITLE_LABELS, type DocumentType } from '../../../domain/entities/Document.js';
import {
  formatFinancialYearDisplay,
  normalizeFinancialYearCode,
} from '../../../domain/services/IndianGstRegistry.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

export interface DocumentControllerDependencies {
  listDocuments: ListDocumentsUseCase;
  getDocumentById: GetDocumentByIdUseCase;
  getOrderDocuments: GetOrderDocumentsUseCase;
  downloadDocument: DownloadDocumentUseCase;
  issueSellerInvoice: IssueSellerInvoiceUseCase;
  issueOrderSummary: IssueOrderSummaryUseCase;
  resendDocumentEmail: ResendDocumentEmailUseCase;
  getGstSummary: GetGstSummaryUseCase;
}

export interface DocumentController {
  listDocuments(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getOrderDocuments(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getDocumentById(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  downloadDocument(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  publicDownloadDocument(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  issueSellerInvoice(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  resendEmail(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getGstSummary(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createDocumentController = (
  deps: DocumentControllerDependencies,
): DocumentController => ({
  async listDocuments(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required');
      const { page, limit, documentType, financialYear, status, orderId, shopId, search, startDate, endDate } =
        req.query;

      const result = await deps.listDocuments({
        requestingUser: { id: req.user.id, role: req.user.role },
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
        documentType: documentType ? (String(documentType) as DocumentType | 'all') : undefined,
        financialYear: financialYear ? normalizeFinancialYearCode(String(financialYear)) : undefined,
        status: status ? String(status) : undefined,
        orderId: orderId ? String(orderId) : undefined,
        shopId: shopId ? String(shopId) : undefined,
        search: search ? String(search) : undefined,
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
      });

      res.status(200).json({
        success: true,
        data: result.documents,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: result.totalPages,
        },
      });
    } catch (error) {
      next(error);
    }
  },

  async getOrderDocuments(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required');
      const docs = await deps.getOrderDocuments({
        orderId: req.params.orderId,
        requestingUser: { id: req.user.id, role: req.user.role },
      });

      res.status(200).json({
        success: true,
        data: docs,
      });
    } catch (error) {
      next(error);
    }
  },

  async getDocumentById(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required');
      const result = await deps.getDocumentById({
        documentId: req.params.documentId,
        requestingUser: { id: req.user.id, role: req.user.role },
      });

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },

  async downloadDocument(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required');
      const format = (req.query.format ? String(req.query.format).toLowerCase() : 'pdf') as
        | 'pdf'
        | 'html'
        | 'json';

      const result = await deps.downloadDocument({
        documentId: req.params.documentId,
        format,
        requestingUser: { id: req.user.id, role: req.user.role },
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
      });

      if (result.format === 'json') {
        res.status(200).json({ success: true, data: result.document });
        return;
      }

      if (result.format === 'html') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Disposition', `inline; filename="${result.filename}"`);
        res.status(200).send(result.htmlContent || '');
        return;
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.status(200).send(result.pdfBuffer);
    } catch (error) {
      next(error);
    }
  },

  async publicDownloadDocument(req, res, next) {
    try {
      const token = req.query.token ? String(req.query.token) : '';
      const format = (req.query.format ? String(req.query.format).toLowerCase() : 'pdf') as
        | 'pdf'
        | 'html'
        | 'json';

      const result = await deps.downloadDocument({
        token,
        format,
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
      });

      if (result.format === 'json') {
        res.status(200).json({ success: true, data: result.document });
        return;
      }

      if (result.format === 'html') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Disposition', `inline; filename="${result.filename}"`);
        res.status(200).send(result.htmlContent || '');
        return;
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.status(200).send(result.pdfBuffer);
    } catch (error) {
      next(error);
    }
  },

  async issueSellerInvoice(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required');
      const { orderId } = req.params;
      const { sellerOrderId } = req.body;

      const issued = await deps.issueSellerInvoice({
        orderId,
        sellerOrderId,
        actorId: req.user.id,
        actorRole: req.user.role,
      });

      res.status(issued.isIdempotentReplay ? 200 : 201).json({
        success: true,
        message: issued.isIdempotentReplay
          ? 'Seller invoice already issued'
          : 'Seller invoice issued successfully',
        data: issued,
      });
    } catch (error) {
      next(error);
    }
  },

  async resendEmail(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required');
      const result = await deps.resendDocumentEmail({
        documentId: req.params.documentId,
        recipientEmail: req.body?.recipientEmail,
        requestingUser: { id: req.user.id, role: req.user.role },
      });

      res.status(200).json({
        success: true,
        message: 'Document email dispatched',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },

  async getGstSummary(req, res, next) {
    try {
      if (!req.user?.id) throw new UnauthorizedError('Authentication required');
      const { shopId, financialYear, startDate, endDate, format } = req.query;

      const summary = await deps.getGstSummary({
        requestingUser: { id: req.user.id, role: req.user.role },
        shopId: shopId ? String(shopId) : undefined,
        financialYear: financialYear ? normalizeFinancialYearCode(String(financialYear)) : undefined,
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
      });

      if (String(format || '').toLowerCase() === 'csv') {
        const csvCell = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
        const header = [
          'Financial Year',
          'Document Type',
          'Document Count',
          'Taxable Value (INR)',
          'CGST (INR)',
          'SGST (INR)',
          'IGST (INR)',
          'Total GST (INR)',
          'Grand Total (INR)',
        ]
          .map(csvCell)
          .join(',');

        const lines = summary.rows.map((r) =>
          [
            formatFinancialYearDisplay(r.financialYear),
            DOCUMENT_TITLE_LABELS[r.documentType] || r.documentType,
            r.documentCount,
            r.taxableAmount.toFixed(2),
            r.cgstAmount.toFixed(2),
            r.sgstAmount.toFixed(2),
            r.igstAmount.toFixed(2),
            r.totalTaxAmount.toFixed(2),
            r.grandTotalAmount.toFixed(2),
          ]
            .map(csvCell)
            .join(','),
        );

        const totalDocs = summary.rows.reduce((sum, r) => sum + r.documentCount, 0);
        const netCgst = Math.max(0, summary.totals.grossCgst);
        const netSgst = Math.max(0, summary.totals.grossSgst);
        const netIgst = Math.max(0, summary.totals.grossIgst);
        const netGrand = summary.rows.reduce(
          (sum, r) =>
            r.documentType === 'credit_note'
              ? sum - r.grandTotalAmount
              : sum + r.grandTotalAmount,
          0,
        );

        const totalsRow = [
          financialYear ? formatFinancialYearDisplay(normalizeFinancialYearCode(String(financialYear))) : 'ALL',
          'NET TOTAL (After Credit Notes)',
          totalDocs,
          summary.totals.netTaxable.toFixed(2),
          netCgst.toFixed(2),
          netSgst.toFixed(2),
          netIgst.toFixed(2),
          summary.totals.netOutputTax.toFixed(2),
          Math.max(0, netGrand).toFixed(2),
        ]
          .map(csvCell)
          .join(',');

        const csvBody = `\uFEFF${[header, ...lines, totalsRow].join('\r\n')}`;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="deedamart-gst-summary.csv"');
        res.status(200).send(csvBody);
        return;
      }

      res.status(200).json({
        success: true,
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  },
});
