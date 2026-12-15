import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export const renderAdminShopRegisteredEmail = (data: {
  shopId: string;
  shopName: string;
  ownerName: string;
  ownerEmail: string;
  category?: string;
  location?: string;
  adminUrl: string;
}): RenderedEmail => {
  const subject = `[Admin] New Shop Registered: ${data.shopName}`;
  const html = renderBaseEmailLayout({
    preheader: `New shop "${data.shopName}" registered on Deeda-Mart.`,
    badgeText: 'New Shop',
    badgeTone: 'indigo',
    title: 'New Shop Registration',
    subtitle: data.shopName,
    bodyHtml: `<p style="margin:0 0 12px;">A new storefront has been created on Deeda-Mart:</p>
      ${renderKeyValueBoxHtml([
        { label: 'Shop Name', value: data.shopName },
        { label: 'Shop ID', value: data.shopId },
        { label: 'Owner', value: `${data.ownerName} (${data.ownerEmail})` },
        { label: 'Category', value: data.category || 'General' },
        { label: 'Location', value: data.location || 'Not specified' },
      ])}`,
    ctaLabel: 'Review Shops in Admin',
    ctaUrl: data.adminUrl,
  });

  const text = `[Admin] New shop registered: ${data.shopName} (${data.shopId}) by ${data.ownerName} <${data.ownerEmail}>.\nAdmin: ${data.adminUrl}`;
  return { subject, html, text };
};

export const renderAdminWebhookFailureEmail = (data: {
  eventId?: string;
  eventType?: string;
  gatewayOrderId?: string;
  orderId?: string;
  errorMessage: string;
  adminUrl: string;
}): RenderedEmail => {
  const subject = `[Admin Alert] Payment Webhook Failure (${data.eventType || 'razorpay'})`;
  const html = renderBaseEmailLayout({
    preheader: `Webhook failure: ${data.errorMessage}`,
    badgeText: 'Webhook Failure',
    badgeTone: 'rose',
    title: 'Payment / Webhook Failure Requiring Attention',
    subtitle: data.eventType || 'Razorpay Webhook',
    bodyHtml: `<p style="margin:0 0 12px;">A payment webhook failed verification or processing and requires operational review:</p>
      ${renderKeyValueBoxHtml([
        { label: 'Event Type', value: data.eventType || 'Unknown' },
        { label: 'Gateway Event ID', value: data.eventId || 'N/A' },
        { label: 'Gateway Order ID', value: data.gatewayOrderId || 'N/A' },
        { label: 'Order ID', value: data.orderId || 'N/A' },
        { label: 'Error', value: data.errorMessage },
      ])}`,
    ctaLabel: 'Open Admin Dashboard',
    ctaUrl: data.adminUrl,
  });

  const text = `[Admin Alert] Webhook failure (${data.eventType || 'unknown'}): ${data.errorMessage}\nEvent ID: ${data.eventId || 'N/A'}\nOrder ID: ${data.orderId || 'N/A'}`;
  return { subject, html, text };
};

export const renderAdminRefundExceptionEmail = (data: {
  orderId: string;
  orderNumber?: string;
  paymentId?: string;
  gatewayPaymentId?: string;
  amount?: number;
  currency?: string;
  reason: string;
  adminUrl: string;
}): RenderedEmail => {
  const subject = `[Admin Urgent] Refund Exception for Order ${data.orderNumber ? `#${data.orderNumber}` : data.orderId}`;
  const pairs = [
    { label: 'Order', value: data.orderNumber ? `#${data.orderNumber} (${data.orderId})` : data.orderId },
    { label: 'Payment ID', value: data.paymentId || 'N/A' },
    { label: 'Gateway Payment ID', value: data.gatewayPaymentId || 'N/A' },
    { label: 'Reason', value: data.reason },
  ];
  if (data.amount !== undefined) {
    pairs.splice(1, 0, {
      label: 'Amount',
      value: formatCurrency(data.amount, data.currency || 'INR'),
    });
  }

  const html = renderBaseEmailLayout({
    preheader: `Refund exception on order ${data.orderNumber || data.orderId}.`,
    badgeText: 'Refund Exception',
    badgeTone: 'rose',
    title: 'Refund Exception Requiring Manual Action',
    subtitle: data.orderNumber ? `Order #${data.orderNumber}` : data.orderId,
    bodyHtml: `<p style="margin:0 0 12px;">An automatic refund failed or an overpayment/late-capture occurred on a cancelled order:</p>
      ${renderKeyValueBoxHtml(pairs)}`,
    ctaLabel: 'Open Admin Dashboard',
    ctaUrl: data.adminUrl,
  });

  const text = `[Admin Urgent] Refund exception for order ${data.orderNumber || data.orderId}: ${data.reason}\nGateway Payment ID: ${data.gatewayPaymentId || 'N/A'}`;
  return { subject, html, text };
};

export const renderAdminShopVerificationRequestEmail = (data: {
  shopId: string;
  shopName: string;
  ownerName: string;
  ownerEmail: string;
  adminUrl: string;
}): RenderedEmail => {
  const subject = `[Admin] Shop Verification Requested: ${data.shopName}`;
  const html = renderBaseEmailLayout({
    preheader: `${data.shopName} requested account verification.`,
    badgeText: 'Verification Request',
    badgeTone: 'amber',
    title: 'Shop Verification Request',
    subtitle: data.shopName,
    bodyHtml: `<p style="margin:0 0 12px;">A shopkeeper submitted a verification request:</p>
      ${renderKeyValueBoxHtml([
        { label: 'Shop Name', value: data.shopName },
        { label: 'Shop ID', value: data.shopId },
        { label: 'Owner', value: `${data.ownerName} (${data.ownerEmail})` },
      ])}`,
    ctaLabel: 'Review Verification',
    ctaUrl: data.adminUrl,
  });

  const text = `[Admin] Shop verification requested: ${data.shopName} (${data.shopId}) by ${data.ownerName} <${data.ownerEmail}>.`;
  return { subject, html, text };
};

export const renderAdminDisputedOrderEmail = (data: {
  disputeId: string;
  orderNumber: string;
  orderId: string;
  reason: string;
  amount?: number;
  currency?: string;
  adminUrl: string;
}): RenderedEmail => {
  const subject = `[Admin Alert] Order Disputed: #${data.orderNumber}`;
  const html = renderBaseEmailLayout({
    preheader: `Dispute opened for Order #${data.orderNumber}.`,
    badgeText: 'Disputed Order',
    badgeTone: 'rose',
    title: 'Disputed Order Alert',
    subtitle: `Order #${data.orderNumber}`,
    bodyHtml: `<p style="margin:0 0 12px;">A customer/gateway dispute was raised on order <strong>#${escapeHtml(data.orderNumber)}</strong>.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Dispute ID', value: data.disputeId },
        { label: 'Order', value: `#${data.orderNumber} (${data.orderId})` },
        ...(data.amount !== undefined
          ? [{ label: 'Amount', value: formatCurrency(data.amount, data.currency || 'INR') }]
          : []),
        { label: 'Reason', value: data.reason },
      ])}`,
    ctaLabel: 'Investigate Dispute',
    ctaUrl: data.adminUrl,
  });

  const text = `[Admin Alert] Disputed order #${data.orderNumber} (${data.disputeId}): ${data.reason}`;
  return { subject, html, text };
};

export const renderAdminPlatformAlertEmail = (data: {
  alertId: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  adminUrl: string;
  isNonAdmin?: boolean;
}): RenderedEmail => {
  const badgeTone =
    data.severity === 'critical' ? 'rose' : data.severity === 'warning' ? 'amber' : 'indigo';
  const prefix = data.isNonAdmin ? 'Deeda-Mart' : 'Admin';
  const subject = `[${prefix} ${data.severity.toUpperCase()}] ${data.title}`;

  const html = renderBaseEmailLayout({
    preheader: data.message,
    badgeText: `Platform ${data.severity}`,
    badgeTone,
    title: data.title,
    subtitle: `Alert ID: ${data.alertId}`,
    bodyHtml: `<p style="margin:0 0 12px;">${escapeHtml(data.message)}</p>`,
    ctaLabel: data.isNonAdmin ? 'View Notifications' : 'Open Admin Console',
    ctaUrl: data.adminUrl,
  });

  const text = `[${prefix} ${data.severity.toUpperCase()}] ${data.title}\n\n${data.message}\n\nAlert ID: ${data.alertId}`;
  return { subject, html, text };
};
