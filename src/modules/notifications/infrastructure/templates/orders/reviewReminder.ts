import { escapeHtml, renderBaseEmailLayout } from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface ReviewReminderTemplateData {
  customerName: string;
  orderNumber: string;
  items: Array<{ productName: string; reviewUrl: string }>;
  orderUrl: string;
}

export const renderReviewReminderEmail = (data: ReviewReminderTemplateData): RenderedEmail => {
  const subject = `How was your order #${data.orderNumber}? Share a review`;
  const listHtml = data.items
    .map(
      (it) =>
        `<li style="margin:6px 0;"><a href="${escapeHtml(it.reviewUrl)}" style="color:#4f46e5;text-decoration:none;font-weight:600;">${escapeHtml(it.productName)}</a></li>`,
    )
    .join('');

  const html = renderBaseEmailLayout({
    preheader: `Tell us what you think about your recent Deeda-Mart order #${data.orderNumber}.`,
    badgeText: 'Feedback',
    badgeTone: 'indigo',
    title: 'How was your recent purchase?',
    subtitle: `Order #${data.orderNumber}`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.customerName)},</p>
      <p style="margin:0 0 12px;">Your feedback helps local sellers improve and helps other shoppers choose with confidence:</p>
      <ul style="padding-left:18px;margin:12px 0;">${listHtml}</ul>`,
    ctaLabel: 'Rate Your Items',
    ctaUrl: data.orderUrl,
  });

  const text = `Hi ${data.customerName},\n\nHow was your order #${data.orderNumber}? Leave a review at: ${data.orderUrl}`;
  return { subject, html, text };
};
