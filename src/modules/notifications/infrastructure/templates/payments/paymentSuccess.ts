import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface PaymentSuccessTemplateData {
  customerName: string;
  orderNumber: string;
  gatewayPaymentId: string;
  amount: number;
  currency: string;
  paymentMethod?: string | null;
  paidAt?: string;
  orderUrl: string;
}

export const renderPaymentSuccessEmail = (data: PaymentSuccessTemplateData): RenderedEmail => {
  const formattedAmount = formatCurrency(data.amount, data.currency);
  const subject = `Payment Receipt: ${formattedAmount} for Order #${data.orderNumber}`;

  const html = renderBaseEmailLayout({
    preheader: `We received your payment of ${formattedAmount} for Order #${data.orderNumber}.`,
    badgeText: 'Payment Successful',
    badgeTone: 'emerald',
    title: 'Payment Receipt',
    subtitle: `Thank you! Your payment of ${formattedAmount} was verified.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Your online payment for Deeda-Mart order <strong>#${escapeHtml(data.orderNumber)}</strong> has been confirmed.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Order Number', value: `#${data.orderNumber}` },
        { label: 'Amount Paid', value: formattedAmount },
        { label: 'Payment Reference', value: data.gatewayPaymentId || 'Verified' },
        { label: 'Payment Method', value: (data.paymentMethod || 'Online').toUpperCase() },
        { label: 'Paid At', value: data.paidAt || new Date().toISOString() },
      ])}`,
    ctaLabel: 'View Order & Receipt',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nPayment Receipt for Order #${data.orderNumber}\nAmount Paid: ${formattedAmount}\nReference: ${data.gatewayPaymentId}\nMethod: ${(data.paymentMethod || 'Online').toUpperCase()}\n\nView order: ${data.orderUrl}`;
  return { subject, html, text };
};
