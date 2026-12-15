import { escapeHtml, formatCurrency, renderBaseEmailLayout } from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface BackInStockEmailData {
  customerName: string;
  productName: string;
  availableQuantity: number;
  price: number;
  productUrl: string;
}

export interface PriceDropEmailData {
  customerName: string;
  productName: string;
  oldPrice: number;
  newPrice: number;
  discountPercent: number;
  productUrl: string;
}

export const renderBackInStockEmail = (data: BackInStockEmailData): RenderedEmail => {
  const subject = `Back in stock: ${data.productName} is available now`;
  const formattedPrice = formatCurrency(data.price, 'INR');

  const html = renderBaseEmailLayout({
    preheader: `${data.productName} is back in stock (${data.availableQuantity} unit(s) available).`,
    badgeText: 'Back in Stock',
    badgeTone: 'emerald',
    title: 'Good news — it’s back in stock!',
    subtitle: data.productName,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">An item you asked us to watch is available again on Deeda-Mart:</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin:14px 0;">
        <p style="margin:0 0 6px;font-weight:700;color:#0f172a;">${escapeHtml(data.productName)}</p>
        <p style="margin:0;font-size:13px;color:#334155;">Current Price: <strong>${escapeHtml(formattedPrice)}</strong> &bull; ${data.availableQuantity} unit(s) available</p>
      </div>
      <p style="margin:0;">Grab yours before stock runs out again.</p>`,
    ctaLabel: 'View Product & Order',
    ctaUrl: data.productUrl,
  });

  const text = `Hi ${data.customerName},\n\n${data.productName} is back in stock at ${formattedPrice} (${data.availableQuantity} available).\nView product: ${data.productUrl}`;
  return { subject, html, text };
};

export const renderPriceDropEmail = (data: PriceDropEmailData): RenderedEmail => {
  const subject = `Price drop (${data.discountPercent}% off): ${data.productName}`;
  const formattedOld = formatCurrency(data.oldPrice, 'INR');
  const formattedNew = formatCurrency(data.newPrice, 'INR');

  const html = renderBaseEmailLayout({
    preheader: `${data.productName} dropped from ${formattedOld} to ${formattedNew} (${data.discountPercent}% off).`,
    badgeText: 'Price Drop',
    badgeTone: 'indigo',
    title: `Price dropped by ${data.discountPercent}%!`,
    subtitle: data.productName,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">A product on your watchlist just dropped in price:</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin:14px 0;">
        <p style="margin:0 0 6px;font-weight:700;color:#0f172a;">${escapeHtml(data.productName)}</p>
        <p style="margin:0;font-size:14px;color:#0f172a;">
          <span style="text-decoration:line-through;color:#94a3b8;margin-right:8px;">${escapeHtml(formattedOld)}</span>
          <strong style="color:#4f46e5;">${escapeHtml(formattedNew)}</strong>
          <span style="margin-left:8px;color:#059669;font-weight:700;">(${data.discountPercent}% OFF)</span>
        </p>
      </div>`,
    ctaLabel: 'Shop Price Drop',
    ctaUrl: data.productUrl,
  });

  const text = `Hi ${data.customerName},\n\nPrice drop alert: ${data.productName} is now ${formattedNew} (was ${formattedOld}, ${data.discountPercent}% off).\nShop now: ${data.productUrl}`;
  return { subject, html, text };
};
