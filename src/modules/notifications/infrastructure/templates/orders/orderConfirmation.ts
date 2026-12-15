import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderItemsPlainText,
  renderItemsTableHtml,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { EmailItemRow, RenderedEmail } from '../shared/types.js';

export interface OrderConfirmationTemplateData {
  customerName: string;
  orderNumber: string;
  orderId: string;
  paymentMethod: string;
  paymentStatus: string;
  grandTotal: number;
  currency: string;
  shippingAddressText: string;
  items: EmailItemRow[];
  orderUrl: string;
}

export const renderOrderConfirmationEmail = (
  data: OrderConfirmationTemplateData,
): RenderedEmail => {
  const subject = `Order Confirmed: #${data.orderNumber}`;
  const formattedTotal = formatCurrency(data.grandTotal, data.currency);

  const html = renderBaseEmailLayout({
    preheader: `Your Deeda-Mart order #${data.orderNumber} (${formattedTotal}) is confirmed.`,
    badgeText: 'Order Placed',
    badgeTone: 'emerald',
    title: 'Thank you for your order!',
    subtitle: `Order #${data.orderNumber} has been received and sent to our sellers.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">We have confirmed your order. Here is a summary of your purchase:</p>
      ${renderKeyValueBoxHtml([
        { label: 'Order Number', value: `#${data.orderNumber}` },
        { label: 'Total Amount', value: formattedTotal },
        { label: 'Payment Method', value: data.paymentMethod.toUpperCase() },
        { label: 'Payment Status', value: data.paymentStatus.toUpperCase() },
        { label: 'Delivery Address', value: data.shippingAddressText },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: 'Track Your Order',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nYour order #${data.orderNumber} (${formattedTotal}) is confirmed.\nPayment: ${data.paymentMethod.toUpperCase()} (${data.paymentStatus})\nDelivery Address: ${data.shippingAddressText}\n\nItems:\n${renderItemsPlainText(data.items, data.currency)}\n\nTrack order: ${data.orderUrl}`;
  return { subject, html, text };
};
