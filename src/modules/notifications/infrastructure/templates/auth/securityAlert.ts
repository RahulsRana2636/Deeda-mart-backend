import { escapeHtml, renderBaseEmailLayout } from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export interface SecurityAlertTemplateData {
  name: string;
  title: string;
  message: string;
  actionUrl?: string;
}

export const renderSecurityAlertEmail = (data: SecurityAlertTemplateData): RenderedEmail => {
  const subject = `Security Alert: ${data.title}`;

  const html = renderBaseEmailLayout({
    preheader: data.message,
    badgeText: 'Security Alert',
    badgeTone: 'amber',
    title: data.title,
    subtitle: 'Important update regarding your Deeda-Mart account security.',
    bodyHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(data.name)},</p>
      <p style="margin:0 0 12px;">${escapeHtml(data.message)}</p>
      <p style="margin:12px 0 0;font-size:12px;color:#64748b;">If you recognize this activity, no further action is needed. If not, please review your active sessions and change your password immediately.</p>`,
    ctaLabel: 'Review Account Security',
    ctaUrl: data.actionUrl || '/profile',
  });

  const text = `Hi ${data.name},\n\n${data.title}\n${data.message}\n\nReview your account security: ${data.actionUrl || '/profile'}`;
  return { subject, html, text };
};
