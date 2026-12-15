import {
  escapeHtml,
  formatCurrency,
  renderBaseEmailLayout,
  renderItemsPlainText,
  renderItemsTableHtml,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { EmailItemRow, RenderedEmail } from '../shared/types.js';

export interface ShopNewOrderTemplateData {
  sellerName: string;
  shopName: string;
  sellerOrderNumber: string;
  parentOrderNumber: string;
  customerName: string;
  paymentMethod: string;
  paymentStatus: string;
  totalAmount: number;
  currency: string;
  items: EmailItemRow[];
  sellerDashboardUrl: string;
}

export const renderShopNewOrderEmail = (data: ShopNewOrderTemplateData): RenderedEmail => {
  const formattedAmount = formatCurrency(data.totalAmount, data.currency);
  const subject = `New Order Awaiting Acceptance: #${data.sellerOrderNumber} (${data.shopName})`;

  const html = renderBaseEmailLayout({
    preheader: `New order #${data.sellerOrderNumber} worth ${formattedAmount} for ${data.shopName}.`,
    badgeText: 'Action Required',
    badgeTone: 'indigo',
    title: 'New Order Received!',
    subtitle: `${data.shopName} has a new order awaiting acceptance.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.sellerName)},</p>
      <p style="margin:0 0 12px;">You have received a new order on Deeda-Mart. Please review and accept it promptly from your Seller Dashboard.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Seller Order', value: `#${data.sellerOrderNumber}` },
        { label: 'Parent Order', value: `#${data.parentOrderNumber}` },
        { label: 'Customer', value: data.customerName },
        { label: 'Order Total', value: formattedAmount },
        { label: 'Payment', value: `${data.paymentMethod.toUpperCase()} (${data.paymentStatus.toUpperCase()})` },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: 'Accept or Manage Order',
    ctaUrl: data.sellerDashboardUrl,
  });

  const text = `Hi ${data.sellerName},\n\nNew order #${data.sellerOrderNumber} for ${data.shopName} (${formattedAmount}).\nCustomer: ${data.customerName}\n\nItems:\n${renderItemsPlainText(data.items, data.currency)}\n\nManage: ${data.sellerDashboardUrl}`;
  return { subject, html, text };
};

export interface ShopOrderCancelledTemplateData {
  sellerName: string;
  shopName: string;
  sellerOrderNumber: string;
  parentOrderNumber: string;
  totalAmount: number;
  currency: string;
  reason?: string | null;
  sellerDashboardUrl: string;
}

export const renderShopOrderCancelledEmail = (
  data: ShopOrderCancelledTemplateData,
): RenderedEmail => {
  const subject = `Order Cancelled: #${data.sellerOrderNumber} (${data.shopName})`;
  const reasonText = data.reason || 'Cancelled by customer.';

  const html = renderBaseEmailLayout({
    preheader: `Seller order #${data.sellerOrderNumber} was cancelled.`,
    badgeText: 'Order Cancelled',
    badgeTone: 'rose',
    title: 'Customer Order Cancelled',
    subtitle: `${data.shopName} — #${data.sellerOrderNumber}`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.sellerName)},</p>
      <p style="margin:0 0 12px;">The following order has been cancelled and reserved inventory has been automatically restored.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Seller Order', value: `#${data.sellerOrderNumber}` },
        { label: 'Parent Order', value: `#${data.parentOrderNumber}` },
        { label: 'Amount', value: formatCurrency(data.totalAmount, data.currency) },
        { label: 'Reason', value: reasonText },
      ])}`,
    ctaLabel: 'Open Seller Orders',
    ctaUrl: data.sellerDashboardUrl,
  });

  const text = `Hi ${data.sellerName},\n\nOrder #${data.sellerOrderNumber} for ${data.shopName} was cancelled.\nReason: ${reasonText}\n\nManage: ${data.sellerDashboardUrl}`;
  return { subject, html, text };
};

export interface LowStockTemplateData {
  sellerName: string;
  productName: string;
  productId: string;
  quantity: number;
  threshold: number;
  inventoryUrl: string;
}

export const renderLowStockEmail = (data: LowStockTemplateData): RenderedEmail => {
  const isOutOfStock = data.quantity <= 0;
  const subject = isOutOfStock
    ? `Out of Stock Alert: ${data.productName}`
    : `Low Stock Alert: ${data.productName} (${data.quantity} left)`;

  const html = renderBaseEmailLayout({
    preheader: `${data.productName} stock is down to ${data.quantity}.`,
    badgeText: isOutOfStock ? 'Out of Stock' : 'Low Stock Alert',
    badgeTone: isOutOfStock ? 'rose' : 'amber',
    title: isOutOfStock ? 'Product Out of Stock' : 'Low Stock Warning',
    subtitle: data.productName,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.sellerName)},</p>
      <p style="margin:0 0 12px;">Your product inventory has dropped to or below your alert threshold of ${data.threshold} units.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Product', value: data.productName },
        { label: 'Remaining Stock', value: `${data.quantity} unit(s)` },
        { label: 'Alert Threshold', value: `${data.threshold} unit(s)` },
      ])}`,
    ctaLabel: 'Restock Product',
    ctaUrl: data.inventoryUrl,
  });

  const text = `Hi ${data.sellerName},\n\nLow stock alert for ${data.productName}: ${data.quantity} remaining (threshold: ${data.threshold}).\nUpdate inventory: ${data.inventoryUrl}`;
  return { subject, html, text };
};

export interface SettlementCompletedTemplateData {
  sellerName: string;
  shopName: string;
  amount: number;
  currency: string;
  referenceNumber?: string;
  settledAt: string;
  dashboardUrl: string;
}

export const renderSettlementCompletedEmail = (
  data: SettlementCompletedTemplateData,
): RenderedEmail => {
  const formattedAmount = formatCurrency(data.amount, data.currency);
  const subject = `Payout Settled: ${formattedAmount} for ${data.shopName}`;

  const html = renderBaseEmailLayout({
    preheader: `Your payout of ${formattedAmount} has been settled.`,
    badgeText: 'Settlement Completed',
    badgeTone: 'emerald',
    title: 'Settlement Completed',
    subtitle: data.shopName,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.sellerName)},</p>
      <p style="margin:0 0 12px;">Your seller payout of <strong>${escapeHtml(formattedAmount)}</strong> has been settled.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Shop', value: data.shopName },
        { label: 'Amount', value: formattedAmount },
        { label: 'Reference', value: data.referenceNumber || 'Completed' },
        { label: 'Settled At', value: data.settledAt },
      ])}`,
    ctaLabel: 'View Seller Dashboard',
    ctaUrl: data.dashboardUrl,
  });

  const text = `Hi ${data.sellerName},\n\nSettlement completed for ${data.shopName}: ${formattedAmount}\nReference: ${data.referenceNumber || 'Completed'}\n\nDashboard: ${data.dashboardUrl}`;
  return { subject, html, text };
};

export interface ShopVerificationUpdateTemplateData {
  sellerName: string;
  shopName: string;
  status: 'approved' | 'rejected' | 'pending_review';
  notes?: string;
  dashboardUrl: string;
}

export const renderShopAccountVerificationEmail = (
  data: ShopVerificationUpdateTemplateData,
): RenderedEmail => {
  const badgeTone =
    data.status === 'approved' ? 'emerald' : data.status === 'rejected' ? 'rose' : 'amber';
  const subject = `Shop Verification Update (${data.shopName}): ${data.status.replace(/_/g, ' ').toUpperCase()}`;

  const html = renderBaseEmailLayout({
    preheader: `Verification status for ${data.shopName}: ${data.status}.`,
    badgeText: 'Account Verification',
    badgeTone,
    title: 'Shop Verification Update',
    subtitle: data.shopName,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.sellerName)},</p>
      <p style="margin:0 0 12px;">The verification status for your shop <strong>${escapeHtml(data.shopName)}</strong> is now <strong>${escapeHtml(data.status.replace(/_/g, ' '))}</strong>.</p>
      ${data.notes ? renderKeyValueBoxHtml([{ label: 'Reviewer Notes', value: data.notes }]) : ''}`,
    ctaLabel: 'Open Seller Hub',
    ctaUrl: data.dashboardUrl,
  });

  const text = `Hi ${data.sellerName},\n\nShop verification status for ${data.shopName}: ${data.status}\n${data.notes ? `Notes: ${data.notes}\n` : ''}\nDashboard: ${data.dashboardUrl}`;
  return { subject, html, text };
};
