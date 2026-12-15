import type { EmailItemRow } from './types.js';

export const escapeHtml = (input: unknown): string => {
  const str = input === null || input === undefined ? '' : String(input);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export const formatCurrency = (amount: number, currency: string = 'INR'): string => {
  const numeric = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(numeric);
  } catch {
    return `${currency || 'INR'} ${numeric.toFixed(2)}`;
  }
};

export interface BaseLayoutOptions {
  preheader?: string;
  badgeText?: string;
  badgeTone?: 'indigo' | 'emerald' | 'amber' | 'rose' | 'slate';
  title: string;
  subtitle?: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}

const BADGE_STYLES: Record<NonNullable<BaseLayoutOptions['badgeTone']>, string> = {
  indigo: 'background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe;',
  emerald: 'background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;',
  amber: 'background:#fffbeb;color:#b45309;border:1px solid #fde68a;',
  rose: 'background:#fff1f2;color:#be123c;border:1px solid #fecdd3;',
  slate: 'background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;',
};

export const renderBaseEmailLayout = (opts: BaseLayoutOptions): string => {
  const badgeStyle = BADGE_STYLES[opts.badgeTone || 'indigo'];
  const ctaBlock =
    opts.ctaLabel && opts.ctaUrl
      ? `<div style="margin:24px 0 8px;">
           <a href="${escapeHtml(opts.ctaUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
             ${escapeHtml(opts.ctaLabel)}
           </a>
         </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  ${opts.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(opts.preheader)}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:22px 28px;background:linear-gradient(135deg,#1e1b4b 0%,#4f46e5 100%);color:#ffffff;">
              <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;">Deeda-Mart</div>
              <div style="font-size:12px;opacity:0.85;margin-top:2px;">Marketplace Notification</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              ${
                opts.badgeText
                  ? `<div style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:12px;${badgeStyle}">${escapeHtml(opts.badgeText)}</div>`
                  : ''
              }
              <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3;color:#0f172a;">${escapeHtml(opts.title)}</h1>
              ${opts.subtitle ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.5;color:#475569;">${escapeHtml(opts.subtitle)}</p>` : ''}
              <div style="font-size:14px;line-height:1.6;color:#334155;">
                ${opts.bodyHtml}
              </div>
              ${ctaBlock}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.5;">
              ${escapeHtml(opts.footerNote || 'This is an automated message from Deeda-Mart. Please do not share sensitive account details over email.')}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
};

export const renderItemsTableHtml = (items: EmailItemRow[], currency: string = 'INR'): string => {
  if (!items || items.length === 0) return '';
  const rows = items
    .map(
      (item) => `<tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;">${escapeHtml(item.productName)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#475569;text-align:center;">${item.quantity}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;text-align:right;font-weight:600;">${escapeHtml(formatCurrency(item.lineTotal, currency))}</td>
      </tr>`,
    )
    .join('');

  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;border-collapse:collapse;">
    <thead>
      <tr style="background:#f8fafc;">
        <th style="padding:10px 12px;text-align:left;font-size:11px;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;">Item</th>
        <th style="padding:10px 12px;text-align:center;font-size:11px;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;">Qty</th>
        <th style="padding:10px 12px;text-align:right;font-size:11px;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;">Total</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
};

export const renderItemsPlainText = (items: EmailItemRow[], currency: string = 'INR'): string =>
  items
    .map((item) => `- ${item.productName} x ${item.quantity} = ${formatCurrency(item.lineTotal, currency)}`)
    .join('\n');

export const renderKeyValueBoxHtml = (pairs: Array<{ label: string; value: string }>): string => {
  const rows = pairs
    .map(
      (p) => `<tr>
        <td style="padding:6px 0;font-size:13px;color:#64748b;width:42%;vertical-align:top;">${escapeHtml(p.label)}</td>
        <td style="padding:6px 0;font-size:13px;color:#0f172a;font-weight:600;vertical-align:top;">${escapeHtml(p.value)}</td>
      </tr>`,
    )
    .join('');

  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
    <tbody>${rows}</tbody>
  </table>`;
};
