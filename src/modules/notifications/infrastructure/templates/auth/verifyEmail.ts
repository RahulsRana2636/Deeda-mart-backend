import { escapeHtml, renderBaseEmailLayout } from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface VerifyEmailTemplateData {
  name: string;
  verificationUrl: string;
  expiresInMinutes?: number;
}

export const renderVerifyEmail = (data: VerifyEmailTemplateData): RenderedEmail => {
  const expiry = data.expiresInMinutes ?? 30;
  const subject = 'Verify your Deeda-Mart email address';

  const html = renderBaseEmailLayout({
    preheader: 'Confirm your email address to secure your Deeda-Mart account.',
    badgeText: 'Email Verification',
    badgeTone: 'indigo',
    title: 'Verify Your Email Address',
    subtitle: `Please confirm your email within ${expiry} minutes.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.name)},</p>
      <p style="margin:0 0 12px;">Click the button below to verify your email address for your Deeda-Mart account. This link expires in ${expiry} minutes.</p>
      <p style="margin:12px 0 0;font-size:12px;color:#64748b;word-break:break-all;">Or copy this link: ${escapeHtml(data.verificationUrl)}</p>`,
    ctaLabel: 'Verify Email',
    ctaUrl: data.verificationUrl,
  });

  const text = `Hi ${data.name},\n\nVerify your Deeda-Mart email address within ${expiry} minutes:\n${data.verificationUrl}`;
  return { subject, html, text };
};
