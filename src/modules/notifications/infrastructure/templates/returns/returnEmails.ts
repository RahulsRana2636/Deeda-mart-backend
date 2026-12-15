import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderItemsPlainText,
  renderItemsTableHtml,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { EmailItemRow, RenderedEmail } from '../shared/types.js';

export interface ReturnRequestedTemplateData {
  recipientName: string;
  orderNumber: string;
  shopName: string;
  reason: string;
  items: EmailItemRow[];
  currency: string;
  actionUrl: string;
  isShopkeeper?: boolean;
}

export const renderReturnRequestedEmail = (data: ReturnRequestedTemplateData): RenderedEmail => {
  const subject = data.isShopkeeper
    ? `Customer Return Request: Order #${data.orderNumber} (${data.shopName})`
    : `Return Request Received: Order #${data.orderNumber}`;

  const html = renderBaseEmailLayout({
    preheader: `Return request for Order #${data.orderNumber}.`,
    badgeText: 'Return Requested',
    badgeTone: 'amber',
    title: data.isShopkeeper ? 'New Customer Return Request' : 'Return Request Acknowledged',
    subtitle: `Order #${data.orderNumber}`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.recipientName)},</p>
      <p style="margin:0 0 12px;">${
        data.isShopkeeper
          ? `A customer has requested a return for order <strong>#${escapeHtml(data.orderNumber)}</strong> from <strong>${escapeHtml(data.shopName)}</strong>.`
          : `We have received your return request for order <strong>#${escapeHtml(data.orderNumber)}</strong>. Our team / seller will review it shortly.`
      }</p>
      ${renderKeyValueBoxHtml([
        { label: 'Order Number', value: `#${data.orderNumber}` },
        { label: 'Shop', value: data.shopName },
        { label: 'Reason', value: data.reason },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: data.isShopkeeper ? 'Review Return Request' : 'Track Return Status',
    ctaUrl: data.actionUrl,
  });

  const text = `Hi ${data.recipientName},\n\nReturn request for Order #${data.orderNumber} (${data.shopName}).\nReason: ${data.reason}\n\n${renderItemsPlainText(data.items, data.currency)}\n\nLink: ${data.actionUrl}`;
  return { subject, html, text };
};

export interface ReturnStatusTemplateData {
  customerName: string;
  orderNumber: string;
  decision: 'approved' | 'rejected';
  reason?: string;
  refundAmount?: number;
  currency?: string;
  orderUrl: string;
}

export const renderReturnStatusEmail = (data: ReturnStatusTemplateData): RenderedEmail => {
  const approved = data.decision === 'approved';
  const subject = `Return ${approved ? 'Approved' : 'Rejected'}: Order #${data.orderNumber}`;

  const pairs = [
    { label: 'Order Number', value: `#${data.orderNumber}` },
    { label: 'Decision', value: approved ? 'Approved' : 'Rejected' },
  ];
  if (approved && data.refundAmount !== undefined) {
    pairs.push({
      label: 'Refund Amount',
      value: formatCurrency(data.refundAmount, data.currency || 'INR'),
    });
  }
  if (data.reason) {
    pairs.push({ label: 'Notes', value: data.reason });
  }

  const html = renderBaseEmailLayout({
    preheader: `Your return request for #${data.orderNumber} was ${data.decision}.`,
    badgeText: approved ? 'Return Approved' : 'Return Rejected',
    badgeTone: approved ? 'emerald' : 'rose',
    title: `Return Request ${approved ? 'Approved' : 'Rejected'}`,
    subtitle: `Order #${data.orderNumber}`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Your return request for order <strong>#${escapeHtml(data.orderNumber)}</strong> has been <strong>${escapeHtml(data.decision)}</strong>.</p>
      ${renderKeyValueBoxHtml(pairs)}`,
    ctaLabel: 'View Order Details',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nYour return request for Order #${data.orderNumber} was ${data.decision}.\n${data.reason ? `Notes: ${data.reason}\n` : ''}\nView: ${data.orderUrl}`;
  return { subject, html, text };
};
