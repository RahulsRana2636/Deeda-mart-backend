import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface PaymentFailedTemplateData {
  customerName: string;
  orderNumber: string;
  amount: number;
  currency: string;
  reason: string;
  checkoutUrl: string;
}

export const renderPaymentFailedEmail = (data: PaymentFailedTemplateData): RenderedEmail => {
  const formattedAmount = formatCurrency(data.amount, data.currency);
  const subject = `Payment Failed for Order #${data.orderNumber}`;

  const html = renderBaseEmailLayout({
    preheader: `Payment of ${formattedAmount} could not be completed for #${data.orderNumber}.`,
    badgeText: 'Payment Failed',
    badgeTone: 'rose',
    title: 'Payment Not Completed',
    subtitle: `Order #${data.orderNumber} was not placed.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">We could not complete your payment of <strong>${escapeHtml(formattedAmount)}</strong>. No order was placed and any reserved items have been released.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Order Reference', value: `#${data.orderNumber}` },
        { label: 'Amount', value: formattedAmount },
        { label: 'Reason', value: data.reason },
      ])}
      <p style="margin:12px 0 0;font-size:13px;color:#475569;">If any amount was debited by your bank, it will be refunded automatically.</p>`,
    ctaLabel: 'Return to Deeda-Mart',
    ctaUrl: data.checkoutUrl,
  });

  const text = `Hi ${data.customerName},\n\nPayment failed for Order #${data.orderNumber} (${formattedAmount}).\nReason: ${data.reason}\n\nVisit: ${data.checkoutUrl}`;
  return { subject, html, text };
};
