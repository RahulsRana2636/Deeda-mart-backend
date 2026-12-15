import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
} from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface DocumentCopyEmailData {
  recipientName?: string;
  documentTitle?: string;
  documentNumber: string;
  documentType: string;
  issuerName: string;
  issuerGstin?: string | null;
  orderNumber?: string | null;
  grandTotalAmount: number;
  currency?: string;
  secureDownloadUrl: string;
  portalUrl?: string;
  attachPdf?: boolean;
  originalDocumentNumber?: string | null;
}

export const renderDocumentCopyEmail = (data: DocumentCopyEmailData): RenderedEmail => {
  const title = data.documentTitle || data.documentType.replace(/_/g, ' ').toUpperCase();
  const formattedAmt = formatCurrency(Number(data.grandTotalAmount || 0), data.currency || 'INR');
  const orderSuffix = data.orderNumber ? ` — Order #${data.orderNumber}` : '';
  const subject = `${title} ${data.documentNumber}${orderSuffix} | Deeda-Mart`;

  const bodyHtml = `
    <p style="margin:0 0 14px;font-size:14px;color:#334155;line-height:1.6;">
      Hi ${escapeHtml(data.recipientName || 'Customer')},
    </p>
    <p style="margin:0 0 16px;font-size:14px;color:#334155;line-height:1.6;">
      Your official <strong>${escapeHtml(title)}</strong> has been issued${data.attachPdf ? ' and is attached as a PDF to this email' : ''}.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin-bottom:16px;font-size:13px;">
      <tr><td style="padding:4px 0;color:#64748b;">Document Number</td><td align="right" style="padding:4px 0;font-weight:700;color:#0f172a;">${escapeHtml(data.documentNumber)}</td></tr>
      <tr><td style="padding:4px 0;color:#64748b;">Issued By</td><td align="right" style="padding:4px 0;font-weight:600;color:#0f172a;">${escapeHtml(data.issuerName)}${data.issuerGstin ? ` (${escapeHtml(data.issuerGstin)})` : ''}</td></tr>
      ${data.orderNumber ? `<tr><td style="padding:4px 0;color:#64748b;">Order Reference</td><td align="right" style="padding:4px 0;color:#0f172a;">#${escapeHtml(data.orderNumber)}</td></tr>` : ''}
      ${data.originalDocumentNumber ? `<tr><td style="padding:4px 0;color:#64748b;">Against Invoice</td><td align="right" style="padding:4px 0;color:#0f172a;">${escapeHtml(data.originalDocumentNumber)}</td></tr>` : ''}
      <tr><td style="padding:6px 0 2px;color:#64748b;border-top:1px solid #e2e8f0;">Total Amount</td><td align="right" style="padding:6px 0 2px;font-weight:800;font-size:15px;color:#0f172a;border-top:1px solid #e2e8f0;">${escapeHtml(formattedAmt)}</td></tr>
    </table>
    ${
      data.portalUrl
        ? `<p style="margin:12px 0 0;font-size:12.5px;color:#475569;">You can also access all your invoices, receipts, and credit notes anytime in your <a href="${escapeHtml(data.portalUrl)}" style="color:#4f46e5;font-weight:600;">Document History</a>.</p>`
        : ''
    }
  `;

  const html = renderBaseEmailLayout({
    preheader: `${title} ${data.documentNumber} (${formattedAmt})`,
    badgeText: title,
    badgeTone: data.documentType === 'credit_note' || data.documentType === 'refund_receipt' ? 'amber' : 'indigo',
    title: `${title} ${data.documentNumber}`,
    subtitle: `Issued by ${data.issuerName}`,
    bodyHtml,
    ctaLabel: 'Download Official PDF',
    ctaUrl: data.secureDownloadUrl,
    footerNote: 'This secure download link expires automatically. Keep this document for your GST and accounting records.',
  });

  const text = `${title} (${data.documentNumber})\nIssued By: ${data.issuerName}\n${data.orderNumber ? `Order #: ${data.orderNumber}\n` : ''}Amount: ${formattedAmt}\nDownload PDF: ${data.secureDownloadUrl}`;

  return { subject, html, text };
};
