import type { DocumentRepository, GstSummaryRow } from '../ports/DocumentRepository.js';
import { ForbiddenError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetGstSummaryDependencies {
  documentRepository: DocumentRepository;
}

export const createGetGstSummary = ({ documentRepository }: GetGstSummaryDependencies) => {
  return async (input: {
    requestingUser: { id: string; role: string };
    shopId?: string;
    financialYear?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<{
    rows: GstSummaryRow[];
    totals: {
      grossTaxable: number;
      grossCgst: number;
      grossSgst: number;
      grossIgst: number;
      grossTax: number;
      creditNoteTaxable: number;
      creditNoteTax: number;
      netTaxable: number;
      netOutputTax: number;
    };
  }> => {
    const { id: userId, role } = input.requestingUser || {};
    if (!userId) {
      throw new UnauthorizedError('Authentication required');
    }
    if (role !== 'admin' && role !== 'shopkeeper') {
      throw new ForbiddenError('Only shopkeepers and administrators can access GST summaries');
    }

    const rows = await documentRepository.getGstSummary({
      issuerId: input.shopId,
      sellerId: role === 'shopkeeper' ? userId : undefined,
      financialYear: input.financialYear,
      startDate: input.startDate,
      endDate: input.endDate,
    });

    const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

    let grossTaxable = 0;
    let grossCgst = 0;
    let grossSgst = 0;
    let grossIgst = 0;
    let grossTax = 0;
    let creditNoteTaxable = 0;
    let creditNoteTax = 0;

    for (const r of rows) {
      if (r.documentType === 'credit_note') {
        creditNoteTaxable = round(creditNoteTaxable + r.taxableAmount);
        creditNoteTax = round(creditNoteTax + r.totalTaxAmount);
      } else if (
        r.documentType === 'seller_tax_invoice' ||
        r.documentType === 'seller_bill_of_supply' ||
        r.documentType === 'seller_retail_invoice'
      ) {
        grossTaxable = round(grossTaxable + r.taxableAmount);
        grossCgst = round(grossCgst + r.cgstAmount);
        grossSgst = round(grossSgst + r.sgstAmount);
        grossIgst = round(grossIgst + r.igstAmount);
        grossTax = round(grossTax + r.totalTaxAmount);
      }
    }

    return {
      rows,
      totals: {
        grossTaxable,
        grossCgst,
        grossSgst,
        grossIgst,
        grossTax,
        creditNoteTaxable,
        creditNoteTax,
        netTaxable: round(Math.max(0, grossTaxable - creditNoteTaxable)),
        netOutputTax: round(Math.max(0, grossTax - creditNoteTax)),
      },
    };
  };
};

export type GetGstSummaryUseCase = ReturnType<typeof createGetGstSummary>;
