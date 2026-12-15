import {
  escapeHtml,
  renderBaseEmailLayout,
  renderItemsPlainText,
  renderItemsTableHtml,
  renderKeyValueBoxHtml,
} from '../shared/baseLayout.js';
import type { EmailItemRow, RenderedEmail } from '../shared/types.js';

export interface OrderSellerUpdateTemplateData {
  customerName: string;
  orderNumber: string;
  sellerOrderNumber: string;
  shopName: string;
  currency: string;
  items: EmailItemRow[];
  orderUrl: string;
  reason?: string | null;
}

export const renderOrderAcceptedEmail = (data: OrderSellerUpdateTemplateData): RenderedEmail => {
  const subject = `Order Accepted by ${data.shopName} (#${data.sellerOrderNumber})`;
  const html = renderBaseEmailLayout({
    preheader: `${data.shopName} accepted your order #${data.sellerOrderNumber}.`,
    badgeText: 'Order Accepted',
    badgeTone: 'emerald',
    title: 'Your order has been accepted!',
    subtitle: `${data.shopName} is preparing your items.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Good news! <strong>${escapeHtml(data.shopName)}</strong> has accepted your package and will pack it soon.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Parent Order', value: `#${data.orderNumber}` },
        { label: 'Package Number', value: `#${data.sellerOrderNumber}` },
        { label: 'Seller', value: data.shopName },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: 'View Order Status',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\n${data.shopName} has accepted your package #${data.sellerOrderNumber} (Order #${data.orderNumber}).\n\n${renderItemsPlainText(data.items, data.currency)}\n\nTrack: ${data.orderUrl}`;
  return { subject, html, text };
};

export const renderOrderRejectedEmail = (data: OrderSellerUpdateTemplateData): RenderedEmail => {
  const subject = `Order Rejected by ${data.shopName} (#${data.sellerOrderNumber})`;
  const reasonText = data.reason || 'Items were unavailable with the seller.';
  const html = renderBaseEmailLayout({
    preheader: `Update regarding your order #${data.sellerOrderNumber}.`,
    badgeText: 'Order Rejected',
    badgeTone: 'rose',
    title: 'Package Rejected by Seller',
    subtitle: `${data.shopName} could not fulfill package #${data.sellerOrderNumber}.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Unfortunately, <strong>${escapeHtml(data.shopName)}</strong> could not accept your package. If you paid online, any applicable refund will be processed to your original payment method.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Parent Order', value: `#${data.orderNumber}` },
        { label: 'Package Number', value: `#${data.sellerOrderNumber}` },
        { label: 'Reason', value: reasonText },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: 'View Order Details',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\n${data.shopName} rejected package #${data.sellerOrderNumber} (Order #${data.orderNumber}).\nReason: ${reasonText}\n\nDetails: ${data.orderUrl}`;
  return { subject, html, text };
};

export const renderOrderShippedEmail = (data: OrderSellerUpdateTemplateData): RenderedEmail => {
  const subject = `Order Shipped: #${data.sellerOrderNumber}`;
  const html = renderBaseEmailLayout({
    preheader: `Your package from ${data.shopName} is on the way!`,
    badgeText: 'Shipped',
    badgeTone: 'indigo',
    title: 'Your package has shipped!',
    subtitle: `${data.shopName} has dispatched #${data.sellerOrderNumber}.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Your package from <strong>${escapeHtml(data.shopName)}</strong> is on its way to your delivery address.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Parent Order', value: `#${data.orderNumber}` },
        { label: 'Package Number', value: `#${data.sellerOrderNumber}` },
        { label: 'Seller', value: data.shopName },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: 'Track Package',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nYour package #${data.sellerOrderNumber} from ${data.shopName} has shipped!\n\nTrack: ${data.orderUrl}`;
  return { subject, html, text };
};

export const renderOutForDeliveryEmail = (data: OrderSellerUpdateTemplateData): RenderedEmail => {
  const subject = `Out for Delivery: #${data.sellerOrderNumber}`;
  const html = renderBaseEmailLayout({
    preheader: `Your Deeda-Mart package #${data.sellerOrderNumber} is out for delivery today.`,
    badgeText: 'Out for Delivery',
    badgeTone: 'amber',
    title: 'Your package is out for delivery!',
    subtitle: `Expect delivery today for #${data.sellerOrderNumber}.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Our delivery partner is on the way with your package from <strong>${escapeHtml(data.shopName)}</strong>.</p>
      ${renderKeyValueBoxHtml([
        { label: 'Parent Order', value: `#${data.orderNumber}` },
        { label: 'Package Number', value: `#${data.sellerOrderNumber}` },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: 'Track Delivery',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nYour package #${data.sellerOrderNumber} is out for delivery today!\n\nTrack: ${data.orderUrl}`;
  return { subject, html, text };
};

export const renderOrderDeliveredEmail = (data: OrderSellerUpdateTemplateData): RenderedEmail => {
  const subject = `Delivered: #${data.sellerOrderNumber}`;
  const html = renderBaseEmailLayout({
    preheader: `Your package #${data.sellerOrderNumber} has been delivered.`,
    badgeText: 'Delivered',
    badgeTone: 'emerald',
    title: 'Your order has been delivered!',
    subtitle: `Package #${data.sellerOrderNumber} from ${data.shopName} arrived.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Your package from <strong>${escapeHtml(data.shopName)}</strong> has been marked as delivered. We hope you love your purchase!</p>
      ${renderKeyValueBoxHtml([
        { label: 'Parent Order', value: `#${data.orderNumber}` },
        { label: 'Package Number', value: `#${data.sellerOrderNumber}` },
      ])}
      ${renderItemsTableHtml(data.items, data.currency)}`,
    ctaLabel: 'View Order',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nYour package #${data.sellerOrderNumber} from ${data.shopName} has been delivered!\n\nView order: ${data.orderUrl}`;
  return { subject, html, text };
};
