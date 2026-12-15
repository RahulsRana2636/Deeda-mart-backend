import type { ShipmentDTO } from '../../application/dto/ShipmentDTO.js';

function escapePdfText(input: string): string {
  return String(input || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapText(text: string, maxChars: number): string[] {
  const normalized = (text || '').trim().replace(/\s+/g, ' ');
  if (!normalized) return [''];
  const words = normalized.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.length > maxChars ? word.slice(0, maxChars) : word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word.length > maxChars ? word.slice(0, maxChars) : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatDateShort(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toISOString().slice(0, 10);
}

/**
 * Generates deterministic pseudo-barcode bar widths for a tracking AWB string
 * so labels render clean vector barcode bars in PDF and SVG/HTML.
 */
function buildBarcodePattern(code: string): Array<{ width: number; isBar: boolean }> {
  const bars: Array<{ width: number; isBar: boolean }> = [
    { width: 2, isBar: true },
    { width: 1, isBar: false },
    { width: 2, isBar: true },
    { width: 2, isBar: false },
  ];

  const normalized = (code || 'DEEDAMART').toUpperCase();
  for (let i = 0; i < normalized.length; i++) {
    const charCode = normalized.charCodeAt(i);
    for (let bit = 0; bit < 4; bit++) {
      const wide = ((charCode >> bit) & 1) === 1;
      bars.push({ width: wide ? 2.4 : 1.1, isBar: true });
      bars.push({ width: ((charCode >> (bit + 2)) & 1) === 1 ? 1.8 : 0.9, isBar: false });
    }
  }

  bars.push({ width: 2, isBar: true }, { width: 1, isBar: false }, { width: 2.5, isBar: true });
  return bars;
}

export const ShippingLabelService = {
  renderPdf(shipment: ShipmentDTO): Buffer {
    const pageW = 360; // 5 inch label width
    const pageH = 540; // 7.5 inch label height

    const ops: string[] = [];
    let y = pageH - 28;

    const text = (str: string, x: number, yPos: number, size = 9, bold = false) => {
      const font = bold ? '/F2' : '/F1';
      ops.push(`BT ${font} ${size} Tf 1 0 0 1 ${x} ${yPos} Tm (${escapePdfText(str)}) Tj ET`);
    };

    const hLine = (yPos: number, thickness = 0.8) => {
      ops.push(`${thickness} w 18 ${yPos} m ${pageW - 18} ${yPos} l S`);
    };

    const rect = (x: number, yPos: number, w: number, h: number, fill = false) => {
      ops.push(`1 w ${x} ${yPos} ${w} ${h} re ${fill ? 'f' : 'S'}`);
    };

    // Outer border
    rect(14, 14, pageW - 28, pageH - 28, false);

    // Header banner
    text('DEEDA-MART EXPRESS', 24, y, 13, true);
    text(
      `${shipment.courierName.toUpperCase()} (${shipment.serviceType.toUpperCase()})`,
      24,
      y - 14,
      9,
      true,
    );

    // Payment badge box on top right
    const badgeLabel = shipment.isCod
      ? `COD: INR ${shipment.codAmount.toFixed(0)}`
      : 'PREPAID';
    rect(pageW - 122, y - 14, 100, 22, false);
    text(badgeLabel, pageW - 114, y - 6, 9, true);

    y -= 26;
    hLine(y, 1.2);

    // Vector Barcode for AWB
    y -= 42;
    const barcodeStartX = 28;
    const maxBarcodeWidth = pageW - 56;
    const pattern = buildBarcodePattern(shipment.trackingNumber);
    const totalPatternUnits = pattern.reduce((sum, seg) => sum + seg.width, 0);
    const scale = Math.min(2.2, maxBarcodeWidth / Math.max(1, totalPatternUnits));
    let cursorX = barcodeStartX;

    ops.push('0 0 0 rg');
    for (const seg of pattern) {
      const segW = seg.width * scale;
      if (seg.isBar) {
        ops.push(`${cursorX.toFixed(2)} ${y} ${segW.toFixed(2)} 34 re f`);
      }
      cursorX += segW;
    }

    y -= 13;
    text(`AWB / TRACKING: ${shipment.trackingNumber}`, 28, y, 10, true);
    y -= 12;
    text(
      `Shipment #: ${shipment.shipmentNumber}   |   ETA: ${formatDateShort(shipment.estimatedDeliveryAt)}`,
      24,
      y,
      8,
      false,
    );

    y -= 10;
    hLine(y, 1);

    // Ship To section
    y -= 15;
    text('DELIVER TO:', 24, y, 9, true);
    y -= 13;

    const addr = shipment.shippingAddressSnapshot;
    const recipientName = addr?.recipientName || shipment.customerName || 'Customer';
    text(recipientName, 24, y, 10, true);
    y -= 12;

    if (addr) {
      const addressLines = [
        addr.houseBuilding,
        addr.street || '',
        [addr.locality, addr.landmark].filter(Boolean).join(', '),
        `${addr.city}${addr.district ? `, ${addr.district}` : ''}, ${addr.state} - ${addr.postalCode}`,
        addr.country || 'India',
      ].filter(Boolean);

      for (const line of addressLines) {
        for (const wrapped of wrapText(line, 52)) {
          text(wrapped, 24, y, 8.5, false);
          y -= 11;
        }
      }
      if (addr.phone) {
        text(`Phone: ${addr.phone}`, 24, y, 8.5, true);
        y -= 12;
      }
    }

    hLine(y + 2, 0.8);

    // Ship From section
    y -= 12;
    text('SHIPPED FROM (SELLER):', 24, y, 8.5, true);
    y -= 12;
    text(shipment.shopName || 'Deeda-Mart Seller', 24, y, 9, true);
    y -= 11;
    if (shipment.shopLocation) {
      for (const wrapped of wrapText(shipment.shopLocation, 52)) {
        text(wrapped, 24, y, 8, false);
        y -= 10;
      }
    }
    text(
      `Order: #${shipment.orderNumber || '-'}   |   Package: #${shipment.sellerOrderNumber || '-'}`,
      24,
      y,
      8,
      false,
    );

    y -= 10;
    hLine(y, 0.8);

    // Package specs & Items
    y -= 13;
    const dims = shipment.dimensionsCm || { length: 20, width: 15, height: 10 };
    text(
      `Weight: ${(shipment.weightGrams / 1000).toFixed(2)} kg (${shipment.weightGrams}g)  |  Dims: ${dims.length}x${dims.width}x${dims.height} cm`,
      24,
      y,
      8,
      true,
    );
    y -= 12;
    text('CONTENTS:', 24, y, 8.5, true);
    y -= 11;

    const maxItemY = 48;
    for (const item of shipment.items || []) {
      if (y < maxItemY) {
        text('... additional items on manifest', 24, y, 8, false);
        break;
      }
      const line = `${item.quantity}x ${item.productName}`;
      for (const wrapped of wrapText(line, 54)) {
        if (y < maxItemY) break;
        text(wrapped, 24, y, 8, false);
        y -= 10;
      }
    }

    // Footer
    hLine(34, 0.8);
    text(`Track online: ${shipment.trackingUrl}`, 24, 22, 7.5, false);

    const contentStream = ops.join('\n');
    const objects = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [5 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
      `5 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
      `6 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    ];

    const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'utf8')];
    const offsets: number[] = [0];
    let currentOffset = chunks[0].length;

    for (const obj of objects) {
      offsets.push(currentOffset);
      const buf = Buffer.from(obj, 'utf8');
      chunks.push(buf);
      currentOffset += buf.length;
    }

    const xrefOffset = currentOffset;
    const totalObjects = objects.length + 1;
    let xref = `xref\n0 ${totalObjects}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    const trailer = `trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(Buffer.from(xref + trailer, 'utf8'));

    return Buffer.concat(chunks);
  },

  renderHtml(shipment: ShipmentDTO): string {
    const addr = shipment.shippingAddressSnapshot;
    const pattern = buildBarcodePattern(shipment.trackingNumber);
    let cursorX = 0;
    const svgBars = pattern
      .map((seg) => {
        const w = seg.width * 2;
        const x = cursorX;
        cursorX += w;
        return seg.isBar ? `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="48" fill="#0f172a" />` : '';
      })
      .join('');

    const dims = shipment.dimensionsCm || { length: 20, width: 15, height: 10 };
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Shipping Label - ${escapeHtml(shipment.trackingNumber)}</title>
  <style>
    body { font-family: Arial, sans-serif; background: #f8fafc; padding: 24px; color: #0f172a; }
    .label { width: 420px; margin: 0 auto; background: #fff; border: 2px solid #0f172a; padding: 16px; }
    .head { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 10px; }
    .badge { border: 2px solid #0f172a; padding: 4px 10px; font-weight: bold; font-size: 12px; }
    .barcode { text-align: center; padding: 12px 0; border-bottom: 1px solid #cbd5e1; }
    .awb { font-family: monospace; font-size: 15px; font-weight: bold; margin-top: 6px; letter-spacing: 1px; }
    .section { padding: 10px 0; border-bottom: 1px solid #cbd5e1; font-size: 12px; line-height: 1.5; }
    .section-title { font-size: 10px; font-weight: bold; text-transform: uppercase; color: #475569; margin-bottom: 4px; }
    ul { margin: 4px 0 0 16px; padding: 0; }
    .foot { padding-top: 8px; font-size: 11px; color: #475569; word-break: break-all; }
  </style>
</head>
<body>
  <div class="label">
    <div class="head">
      <div>
        <div style="font-weight:bold;font-size:16px;">DEEDA-MART EXPRESS</div>
        <div style="font-size:12px;">${escapeHtml(shipment.courierName.toUpperCase())} (${escapeHtml(shipment.serviceType.toUpperCase())})</div>
      </div>
      <div class="badge">${shipment.isCod ? `COD ₹${shipment.codAmount}` : 'PREPAID'}</div>
    </div>
    <div class="barcode">
      <svg viewBox="0 0 ${cursorX.toFixed(1)} 48" width="100%" height="48" preserveAspectRatio="none">${svgBars}</svg>
      <div class="awb">${escapeHtml(shipment.trackingNumber)}</div>
      <div style="font-size:11px;color:#475569;">Shipment #${escapeHtml(shipment.shipmentNumber)} | ETA: ${escapeHtml(formatDateShort(shipment.estimatedDeliveryAt))}</div>
    </div>
    <div class="section">
      <div class="section-title">Deliver To</div>
      <strong>${escapeHtml(addr?.recipientName || shipment.customerName || 'Customer')}</strong><br />
      ${addr ? `${escapeHtml(addr.houseBuilding)}<br />${addr.street ? `${escapeHtml(addr.street)}<br />` : ''}${escapeHtml(addr.city)}, ${escapeHtml(addr.state)} - <strong>${escapeHtml(addr.postalCode)}</strong><br />Phone: ${escapeHtml(addr.phone)}` : 'Address unavailable'}
    </div>
    <div class="section">
      <div class="section-title">Shipped From</div>
      <strong>${escapeHtml(shipment.shopName || 'Seller')}</strong><br />
      ${shipment.shopLocation ? `${escapeHtml(shipment.shopLocation)}<br />` : ''}
      Order: #${escapeHtml(shipment.orderNumber || '-')} | Package: #${escapeHtml(shipment.sellerOrderNumber || '-')}
    </div>
    <div class="section">
      <div class="section-title">Package Contents (${(shipment.weightGrams / 1000).toFixed(2)} kg · ${dims.length}x${dims.width}x${dims.height} cm)</div>
      <ul>
        ${(shipment.items || []).map((i) => `<li>${i.quantity}x ${escapeHtml(i.productName)}</li>`).join('')}
      </ul>
    </div>
    <div class="foot">Track online: ${escapeHtml(shipment.trackingUrl)}</div>
  </div>
</body>
</html>`;
  },
};
