import { escapeHtml, renderBaseEmailLayout } from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface ResetPasswordTemplateData {
  name: string;
  resetUrl: string;
  expiresInMinutes?: number;
}

export const renderResetPasswordEmail = (data: ResetPasswordTemplateData): RenderedEmail => {
  const expiry = data.expiresInMinutes ?? 15;
  const subject = 'Reset your Deeda-Mart password';

  const html = renderBaseEmailLayout({
    preheader: 'Password reset instructions for your Deeda-Mart account.',
    badgeText: 'Security',
    badgeTone: 'amber',
    title: 'Reset Your Password',
    subtitle: `This link expires in ${expiry} minutes.`,
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.name)},</p>
      <p style="margin:0 0 12px;">We received a request to reset your Deeda-Mart password. If you did not request this, you can safely ignore this email.</p>
      <p style="margin:12px 0 0;font-size:12px;color:#64748b;word-break:break-all;">Reset link: ${escapeHtml(data.resetUrl)}</p>`,
    ctaLabel: 'Reset Password',
    ctaUrl: data.resetUrl,
  });

  const text = `Hi ${data.name},\n\nReset your Deeda-Mart password (expires in ${expiry} minutes):\n${data.resetUrl}\n\nIf you didn't request this, ignore this email.`;
  return { subject, html, text };
};
