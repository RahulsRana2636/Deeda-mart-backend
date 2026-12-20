import { escapeHtml, renderBaseEmailLayout } from '../shared/baseLayout.js';
import type { RenderedEmail } from '../shared/types.js';

export const renderSupportTicketCreatedEmail = (data: {
  customerName: string;
  ticketNumber: string;
  subject: string;
  category: string;
  priority: string;
  slaDueAt?: string | null;
  trackingUrl: string;
}): RenderedEmail => {
  const categoryLabel = data.category.replace(/_/g, ' ');
  const slaLine = data.slaDueAt
    ? `<p style="margin:8px 0;color:#475569;font-size:13px;">Expected response by: <strong>${escapeHtml(new Date(data.slaDueAt).toUTCString())}</strong></p>`
    : '';

  const html = renderBaseEmailLayout({
    preheader: `We received your support request #${data.ticketNumber}`,
    badgeText: 'Support Ticket Received',
    badgeTone: 'indigo',
    title: `We've received your request (#${data.ticketNumber})`,
    subtitle: `Hi ${data.customerName}, our support team is reviewing your inquiry.`,
    bodyHtml: `
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:16px 0;">
        <p style="margin:0 0 6px;font-size:14px;color:#0f172a;"><strong>Ticket Number:</strong> ${escapeHtml(data.ticketNumber)}</p>
        <p style="margin:0 0 6px;font-size:14px;color:#0f172a;"><strong>Subject:</strong> ${escapeHtml(data.subject)}</p>
        <p style="margin:0 0 6px;font-size:13px;color:#475569;"><strong>Category:</strong> ${escapeHtml(categoryLabel)}</p>
        <p style="margin:0;font-size:13px;color:#475569;"><strong>Priority:</strong> ${escapeHtml(data.priority.toUpperCase())}</p>
        ${slaLine}
      </div>
      <p style="margin:12px 0;color:#334155;font-size:14px;line-height:1.6;">
        This is an automated confirmation. You can track your ticket status or add additional details at any time using the button below.
      </p>
    `,
    ctaLabel: 'Track Support Ticket',
    ctaUrl: data.trackingUrl,
    footerNote: `Reference [${data.ticketNumber}] in any follow-up correspondence.`,
  });

  return {
    subject: `[${data.ticketNumber}] Support Request Received: ${data.subject}`,
    html,
    text: `Hi ${data.customerName},\n\nWe received your support request #${data.ticketNumber} (${data.subject}).\nCategory: ${categoryLabel} | Priority: ${data.priority}\nTrack your ticket: ${data.trackingUrl}`,
  };
};

export const renderSupportTicketReplyEmail = (data: {
  recipientName: string;
  ticketNumber: string;
  subject: string;
  senderName: string;
  messagePreview: string;
  ticketUrl: string;
}): RenderedEmail => {
  const html = renderBaseEmailLayout({
    preheader: `New reply on ticket #${data.ticketNumber}`,
    badgeText: 'New Support Reply',
    badgeTone: 'indigo',
    title: `New reply on ticket #${data.ticketNumber}`,
    subtitle: `${data.senderName} replied to "${data.subject}"`,
    bodyHtml: `
      <div style="background:#f8fafc;border-left:4px solid #4f46e5;padding:14px 16px;border-radius:4px;margin:16px 0;">
        <p style="margin:0;color:#1e293b;font-size:14px;line-height:1.6;">${escapeHtml(data.messagePreview)}</p>
      </div>
      <p style="margin:12px 0;color:#475569;font-size:13px;">
        Click below to view the full conversation and reply.
      </p>
    `,
    ctaLabel: 'View Conversation',
    ctaUrl: data.ticketUrl,
  });

  return {
    subject: `Re: [${data.ticketNumber}] ${data.subject}`,
    html,
    text: `Hi ${data.recipientName},\n\n${data.senderName} replied to ticket #${data.ticketNumber}:\n"${data.messagePreview}"\n\nView conversation: ${data.ticketUrl}`,
  };
};

export const renderSupportTicketEscalatedEmail = (data: {
  ticketNumber: string;
  subject: string;
  priority: string;
  reason: string;
  adminUrl: string;
}): RenderedEmail => {
  const html = renderBaseEmailLayout({
    preheader: `URGENT: Support ticket #${data.ticketNumber} escalated`,
    badgeText: 'Escalated Ticket',
    badgeTone: 'rose',
    title: `Support Ticket Escalated (#${data.ticketNumber})`,
    subtitle: data.subject,
    bodyHtml: `
      <div style="background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;padding:16px;margin:16px 0;">
        <p style="margin:0 0 6px;font-size:14px;color:#9f1239;"><strong>Priority:</strong> ${escapeHtml(data.priority.toUpperCase())}</p>
        <p style="margin:0;font-size:14px;color:#881337;"><strong>Escalation Reason:</strong> ${escapeHtml(data.reason)}</p>
      </div>
    `,
    ctaLabel: 'Open in Admin Support',
    ctaUrl: data.adminUrl,
  });

  return {
    subject: `[ESCALATED] [${data.ticketNumber}] ${data.subject}`,
    html,
    text: `Support ticket #${data.ticketNumber} (${data.subject}) was escalated.\nPriority: ${data.priority}\nReason: ${data.reason}\nReview: ${data.adminUrl}`,
  };
};

export const renderSupportTicketResolvedEmail = (data: {
  customerName: string;
  ticketNumber: string;
  subject: string;
  resolutionSummary: string;
  ticketUrl: string;
}): RenderedEmail => {
  const html = renderBaseEmailLayout({
    preheader: `Your support ticket #${data.ticketNumber} has been resolved`,
    badgeText: 'Ticket Resolved',
    badgeTone: 'emerald',
    title: `Ticket #${data.ticketNumber} Resolved`,
    subtitle: `Hi ${data.customerName}, your support request has been marked as resolved.`,
    bodyHtml: `
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:16px;margin:16px 0;">
        <p style="margin:0 0 6px;font-size:13px;color:#065f46;font-weight:600;">Resolution Summary</p>
        <p style="margin:0;font-size:14px;color:#064e3b;line-height:1.6;">${escapeHtml(data.resolutionSummary)}</p>
      </div>
      <p style="margin:12px 0;color:#475569;font-size:13px;">
        If you still need assistance, simply reply to the ticket to reopen it.
      </p>
    `,
    ctaLabel: 'View Ticket',
    ctaUrl: data.ticketUrl,
  });

  return {
    subject: `[${data.ticketNumber}] Resolved: ${data.subject}`,
    html,
    text: `Hi ${data.customerName},\n\nYour support ticket #${data.ticketNumber} (${data.subject}) has been resolved.\nSummary: ${data.resolutionSummary}\nView ticket: ${data.ticketUrl}`,
  };
};
