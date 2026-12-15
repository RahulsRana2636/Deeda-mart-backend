import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface RefundTemplateData {
  recipientName: string;
  orderNumber: string;
  amount: number;
  currency: string;
  refundId?: string | null;
  reason: string;
  orderUrl: string;
  isShopkeeper?: boolean;
}

export const renderRefundInitiatedEmail = (data: RefundTemplateData): RenderedEmail => {
  const formattedAmount = formatCurrency(data.amount, data.currency);
  const subject = `Refund Initiated: ${formattedAmount} for Order #${data.orderNumber}`;

  const html = renderBaseEmailLayout({
    preheader: `A refund of ${formattedAmount} has been initiated for #${data.orderNumber}.`,
    badgeText: 'Refund Initiated',
    badgeTone: 'amber',
    title: 'Refund Initiated',
    subtitle: `Order #${data.orderNumber}`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.recipientName)},</p>
      <p style="margin:0 0 12px;">${
        data.isShopkeeper
          ? `A refund of <strong>${escapeHtml(formattedAmount)}</strong> has been initiated for customer order <strong>#${escapeHtml(data.orderNumber)}</strong>.`
          : `We have initiated a refund of <strong>${escapeHtml(formattedAmount)}</strong> to your original payment method. Banks typically credit refunds within 3–5 business days.`
      }</p>
      ${renderKeyValueBoxHtml([
        { label: 'Order Number', value: `#${data.orderNumber}` },
        { label: 'Refund Amount', value: formattedAmount },
        { label: 'Refund Reference', value: data.refundId || 'Processing' },
        { label: 'Reason', value: data.reason },
      ])}`,
    ctaLabel: 'View Order',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.recipientName},\n\nRefund initiated for Order #${data.orderNumber}: ${formattedAmount}\nReference: ${data.refundId || 'Processing'}\nReason: ${data.reason}\n\nView order: ${data.orderUrl}`;
  return { subject, html, text };
};

export const renderRefundConfirmationEmail = (data: RefundTemplateData): RenderedEmail => {
  const formattedAmount = formatCurrency(data.amount, data.currency);
  const subject = `Refund Completed: ${formattedAmount} for Order #${data.orderNumber}`;

  const html = renderBaseEmailLayout({
    preheader: `Your refund of ${formattedAmount} for #${data.orderNumber} is complete.`,
    badgeText: 'Refund Completed',
    badgeTone: 'emerald',
    title: 'Refund Confirmation',
    subtitle: `Order #${data.orderNumber}`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.recipientName)},</p>
      <p style="margin:0 0 12px;">${
        data.isShopkeeper
          ? `The refund of <strong>${escapeHtml(formattedAmount)}</strong> for order <strong>#${escapeHtml(data.orderNumber)}</strong> has been completed.`
          : `Your refund of <strong>${escapeHtml(formattedAmount)}</strong> for order <strong>#${escapeHtml(data.orderNumber)}</strong> has been completed.`
      }</p>
      ${renderKeyValueBoxHtml([
        { label: 'Order Number', value: `#${data.orderNumber}` },
        { label: 'Refunded Amount', value: formattedAmount },
        { label: 'Refund ID', value: data.refundId || 'Completed' },
        { label: 'Reason', value: data.reason },
      ])}`,
    ctaLabel: 'View Order',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.recipientName},\n\nRefund completed for Order #${data.orderNumber}: ${formattedAmount}\nRefund ID: ${data.refundId || 'Completed'}\n\nView order: ${data.orderUrl}`;
  return { subject, html, text };
};
