import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface OrderCancelledTemplateData {
  customerName: string;
  orderNumber: string;
  grandTotal: number;
  currency: string;
  reason?: string | null;
  orderUrl: string;
  isPaidOnline?: boolean;
}

export const renderOrderCancelledEmail = (data: OrderCancelledTemplateData): RenderedEmail => {
  const subject = `Order Cancelled: #${data.orderNumber}`;
  const reasonText = data.reason || 'Cancelled upon request.';
  const refundNote = data.isPaidOnline
    ? 'Since you paid online, any eligible refund will be processed back to your original payment method.'
    : 'No online payment refund is needed for this cancellation.';

  const html = renderBaseEmailLayout({
    preheader: `Order #${data.orderNumber} has been cancelled.`,
    badgeText: 'Cancelled',
    badgeTone: 'rose',
    title: 'Order Cancelled',
    subtitle: `Order #${data.orderNumber} has been cancelled.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Your order <strong>#${escapeHtml(data.orderNumber)}</strong> has been cancelled. ${escapeHtml(refundNote)}</p>
      ${renderKeyValueBoxHtml([
        { label: 'Order Number', value: `#${data.orderNumber}` },
        { label: 'Order Amount', value: formatCurrency(data.grandTotal, data.currency) },
        { label: 'Reason', value: reasonText },
      ])}`,
    ctaLabel: 'View Order Details',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nOrder #${data.orderNumber} (${formatCurrency(data.grandTotal, data.currency)}) has been cancelled.\nReason: ${reasonText}\n${refundNote}\n\nDetails: ${data.orderUrl}`;
  return { subject, html, text };
};
