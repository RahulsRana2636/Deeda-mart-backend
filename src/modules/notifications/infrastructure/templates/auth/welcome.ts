import { escapeHtml, renderBaseEmailLayout } from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface WelcomeTemplateData {
  name: string;
  role: string;
  dashboardUrl: string;
}

export const renderWelcomeEmail = (data: WelcomeTemplateData): RenderedEmail => {
  const isShopkeeper = data.role === 'shopkeeper';
  const subject = isShopkeeper
    ? 'Welcome to Deeda-Mart Seller Hub!'
    : 'Welcome to Deeda-Mart!';

  const roleMessage = isShopkeeper
    ? 'Your seller account is active. You can now set up your storefront, list products, and start accepting customer orders.'
    : 'Your Deeda-Mart account is ready. Explore local shops, track orders in real time, and enjoy fast checkout.';

  const html = renderBaseEmailLayout({
    preheader: `Welcome to Deeda-Mart, ${data.name}!`,
    badgeText: isShopkeeper ? 'Seller Onboarding' : 'Welcome',
    badgeTone: 'indigo',
    title: `Welcome aboard, ${data.name}!`,
    subtitle: 'Thank you for joining Deeda-Mart.',
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.name)},</p>
      <p style="margin:0 0 12px;">${escapeHtml(roleMessage)}</p>`,
    ctaLabel: isShopkeeper ? 'Open Seller Dashboard' : 'Start Shopping',
    ctaUrl: data.dashboardUrl,
  });

  const text = `Welcome to Deeda-Mart, ${data.name}!\n\n${roleMessage}\n\nVisit: ${data.dashboardUrl}`;
  return { subject, html, text };
};
