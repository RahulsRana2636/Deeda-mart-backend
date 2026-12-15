import type { DocumentPdfPort } from '../../application/ports/DocumentPdfPort.js';
import type { DocumentDTO, DocumentSnapshot } from '../../domain/entities/Document.js';
import { formatFinancialYearDisplay } from '../../domain/services/IndianGstRegistry.js';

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

function fmtMoney(val: number): string {
  return Number(val || 0).toFixed(2);
}

function fmtInrPdf(val: number): string {
  return `INR ${fmtMoney(val)}`;
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toISOString().slice(0, 10);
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

export const createDocumentPdfService = (): DocumentPdfPort => {
  return {
    renderPdf(doc: DocumentDTO): Buffer {
      const snap: DocumentSnapshot = doc.snapshotData;
      const pageW = 595;
      const pageH = 842;
      const marginX = 36;
      const contentW = pageW - marginX * 2;
      const minY = 62;

      const pages: string[][] = [];
      let ops: string[] = [];
      let y = pageH - 40;

      const pushPage = () => {
        ops = [];
        pages.push(ops);
        y = pageH - 40;
      };

      const ensureSpace = (needed: number) => {
        if (y - needed < minY) {
          pushPage();
        }
      };

      const drawText = (
        str: string,
        x: number,
        yPos: number,
        size = 9,
        bold = false,
      ) => {
        const font = bold ? '/F2' : '/F1';
        ops.push(`BT ${font} ${size} Tf 1 0 0 1 ${x} ${yPos} Tm (${escapePdfText(str)}) Tj ET`);
      };

      const drawRightText = (
        str: string,
        rightX: number,
        yPos: number,
        size = 9,
        bold = false,
      ) => {
        const approxCharW = size * (bold ? 0.56 : 0.52);
        const estX = Math.max(marginX, rightX - str.length * approxCharW);
        drawText(str, estX, yPos, size, bold);
      };

      const drawHLine = (yPos: number, thickness = 0.6) => {
        ops.push(`${thickness} w ${marginX} ${yPos} m ${pageW - marginX} ${yPos} l S`);
      };

      const drawBox = (x: number, bottomY: number, w: number, h: number) => {
        ops.push(`0.6 w ${x} ${bottomY} ${w} ${h} re S`);
      };

      pushPage();

      // Header Banner
      drawText(snap.title || 'DOCUMENT', marginX, y, 15, true);
      drawRightText(`Doc #: ${doc.documentNumber}`, pageW - marginX, y, 10, true);
      y -= 15;
      if (snap.subtitle) {
        drawText(snap.subtitle, marginX, y, 9, false);
      }
      drawRightText(`Issued: ${fmtDate(doc.issuedAt)}  |  FY ${formatFinancialYearDisplay(doc.financialYear)}`, pageW - marginX, y, 8.5, false);
      y -= 10;
      drawHLine(y, 1.2);
      y -= 14;

      // Credit Note Original Invoice Reference Banner
      if (doc.documentType === 'credit_note' && snap.originalDocumentNumber) {
        ensureSpace(28);
        drawBox(marginX, y - 16, contentW, 22);
        drawText(
          `Credit Note Against Invoice: ${snap.originalDocumentNumber} (Issued ${fmtDate(snap.originalDocumentDate)})   |   Reason: ${snap.refundReason || 'Refund / Return'}`,
          marginX + 8,
          y - 8,
          8.5,
          true,
        );
        y -= 28;
      }

      // Party Block: Issuer (Left) & Recipient / Place of Supply (Right)
      ensureSpace(95);
      const colMid = marginX + contentW / 2 + 8;
      const startPartyY = y;

      drawText(doc.issuerType === 'shop' ? 'SOLD BY (SUPPLIER):' : 'ISSUED BY:', marginX, y, 8.5, true);
      drawText('BILLED TO / RECIPIENT:', colMid, y, 8.5, true);
      y -= 13;

      let leftY = y;
      const issuerName = snap.issuer.legalName || snap.issuer.name;
      for (const l of wrapText(issuerName, 40)) {
        drawText(l, marginX, leftY, 9, true);
        leftY -= 11;
      }
      if (snap.issuer.gstin) {
        drawText(`GSTIN: ${snap.issuer.gstin}`, marginX, leftY, 8.5, true);
        leftY -= 11;
      }
      if (snap.issuer.pan) {
        drawText(`PAN: ${snap.issuer.pan}`, marginX, leftY, 8, false);
        leftY -= 10;
      }
      if (snap.issuer.stateCode || snap.issuer.state) {
        drawText(
          `State: ${snap.issuer.state || '-'} (${snap.issuer.stateCode || '-'})`,
          marginX,
          leftY,
          8,
          false,
        );
        leftY -= 10;
      }
      for (const addrLine of (snap.issuer.addressLines || []).slice(0, 3)) {
        for (const w of wrapText(addrLine, 44)) {
          drawText(w, marginX, leftY, 8, false);
          leftY -= 10;
        }
      }

      let rightY = y;
      const recName = snap.recipient.legalName || snap.recipient.name;
      for (const l of wrapText(recName, 40)) {
        drawText(l, colMid, rightY, 9, true);
        rightY -= 11;
      }
      if (snap.recipient.gstin) {
        drawText(`Buyer GSTIN: ${snap.recipient.gstin}`, colMid, rightY, 8.5, true);
        rightY -= 11;
      }
      for (const addrLine of (snap.recipient.addressLines || []).slice(0, 4)) {
        for (const w of wrapText(addrLine, 44)) {
          drawText(w, colMid, rightY, 8, false);
          rightY -= 10;
        }
      }
      if (snap.recipient.phone) {
        drawText(`Phone: ${snap.recipient.phone}`, colMid, rightY, 8, false);
        rightY -= 10;
      }

      y = Math.min(leftY, rightY, startPartyY - 40) - 6;
      drawHLine(y, 0.7);
      y -= 13;

      // Order / Payment / Place of Supply Metadata Strip
      ensureSpace(34);
      const meta1Parts: string[] = [];
      if (snap.orderNumber) meta1Parts.push(`Order #: ${snap.orderNumber}`);
      if (snap.sellerOrderNumber) meta1Parts.push(`Package #: ${snap.sellerOrderNumber}`);
      if (snap.orderDate) meta1Parts.push(`Order Date: ${fmtDate(snap.orderDate)}`);
      if (snap.refundNumber) meta1Parts.push(`Refund #: ${snap.refundNumber}`);
      drawText(meta1Parts.join('   |   ') || `Document: ${doc.documentNumber}`, marginX, y, 8.5, false);
      y -= 12;

      const meta2Parts: string[] = [];
      if (snap.paymentMethod) meta2Parts.push(`Payment: ${snap.paymentMethod.toUpperCase()}`);
      if (snap.gatewayPaymentId) meta2Parts.push(`Txn Ref: ${snap.gatewayPaymentId}`);
      if (snap.gatewayRefundId) meta2Parts.push(`Refund Ref: ${snap.gatewayRefundId}`);
      if (snap.placeOfSupplyState || snap.placeOfSupplyCode) {
        meta2Parts.push(
          `Place of Supply: ${snap.placeOfSupplyState || '-'} (${snap.placeOfSupplyCode || '-'}) - ${doc.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST+SGST)'}`,
        );
      }
      if (meta2Parts.length > 0) {
        drawText(meta2Parts.join('   |   '), marginX, y, 8, false);
        y -= 12;
      }
      drawHLine(y, 0.8);
      y -= 14;

      // Line Items Table (for invoices, credit notes, receipts with items)
      const items = snap.items || [];
      if (items.length > 0) {
        ensureSpace(32);
        const drawTableHeader = () => {
          drawText('#', marginX, y, 8, true);
          drawText('Item / Description', marginX + 18, y, 8, true);
          drawText('HSN', marginX + 200, y, 8, true);
          drawRightText('Qty', marginX + 258, y, 8, true);
          drawRightText('Taxable', marginX + 322, y, 8, true);
          drawRightText('GST%', marginX + 364, y, 8, true);
          drawRightText(doc.isInterState ? 'IGST' : 'CGST+SGST', marginX + 448, y, 8, true);
          drawRightText('Total', pageW - marginX, y, 8, true);
          y -= 6;
          drawHLine(y, 0.7);
          y -= 12;
        };

        drawTableHeader();

        for (const item of items) {
          const descLines = wrapText(
            item.variantLabel ? `${item.description} (${item.variantLabel})` : item.description,
            32,
          );
          const rowHeight = Math.max(14, descLines.length * 10 + 4);
          if (y - rowHeight < minY) {
            pushPage();
            drawTableHeader();
          }

          drawText(String(item.lineNumber), marginX, y, 8, false);
          drawText(descLines[0], marginX + 18, y, 8, false);
          drawText(item.hsnCode || '-', marginX + 200, y, 8, false);
          drawRightText(String(item.quantity), marginX + 258, y, 8, false);
          drawRightText(fmtMoney(item.taxableAmount), marginX + 322, y, 8, false);
          drawRightText(`${Number(item.gstRate || 0)}%`, marginX + 364, y, 8, false);

          const taxDisplay = doc.isInterState
            ? fmtMoney(item.igstAmount)
            : `${fmtMoney(item.cgstAmount)}+${fmtMoney(item.sgstAmount)}`;
          drawRightText(taxDisplay, marginX + 448, y, 7.5, false);
          drawRightText(fmtMoney(item.lineTotal), pageW - marginX, y, 8, true);

          for (let i = 1; i < descLines.length; i++) {
            y -= 10;
            drawText(descLines[i], marginX + 18, y, 7.5, false);
          }

          y -= 13;
        }
        drawHLine(y + 4, 0.7);
        y -= 12;
      }

      // Packages summary (for Order Summary multi-seller documents)
      if (snap.packages && snap.packages.length > 0 && items.length === 0) {
        ensureSpace(30);
        drawText('SELLER PACKAGES BREAKDOWN', marginX, y, 9, true);
        y -= 14;
        for (const pkg of snap.packages) {
          ensureSpace(35);
          drawText(
            `${pkg.shopName} [${pkg.sellerOrderNumber}]${pkg.sellerGstin ? `  GSTIN: ${pkg.sellerGstin}` : ''}`,
            marginX,
            y,
            8.5,
            true,
          );
          drawRightText(fmtInrPdf(pkg.totalAmount), pageW - marginX, y, 8.5, true);
          y -= 12;
          for (const it of pkg.items) {
            ensureSpace(14);
            drawText(`  - ${it.productName} x${it.quantity}`, marginX + 8, y, 8, false);
            drawRightText(fmtInrPdf(it.lineTotal), pageW - marginX, y, 8, false);
            y -= 11;
          }
          y -= 4;
        }
        drawHLine(y + 2, 0.7);
        y -= 12;
      }

      // Totals Summary Block
      ensureSpace(140);
      const totalsLeftX = pageW - marginX - 220;
      const drawTotalRow = (label: string, value: string, bold = false) => {
        drawText(label, totalsLeftX, y, bold ? 9.5 : 8.5, bold);
        drawRightText(value, pageW - marginX, y, bold ? 9.5 : 8.5, bold);
        y -= 13;
      };

      const isSellerInvoiceDoc = [
        'seller_tax_invoice',
        'seller_bill_of_supply',
        'seller_retail_invoice',
      ].includes(doc.documentType);

      if (snap.totals.discountAmount > 0 && snap.totals.subtotalAmount > 0) {
        drawTotalRow('Item Subtotal:', fmtInrPdf(snap.totals.subtotalAmount));
        drawTotalRow('Discount:', `-${fmtInrPdf(snap.totals.discountAmount)}`);
      }
      drawTotalRow('Taxable Value:', fmtInrPdf(snap.totals.taxableAmount));
      if (snap.totals.shippingAmount > 0) {
        const shipLabel = isSellerInvoiceDoc
          ? 'Shipping (Included in Items):'
          : doc.documentType === 'refund_receipt'
            ? 'Shipping Refund (Included):'
            : 'Shipping / Delivery:';
        drawTotalRow(shipLabel, fmtInrPdf(snap.totals.shippingAmount));
      }
      if (doc.isGstApplicable) {
        if (doc.isInterState) {
          drawTotalRow('IGST:', fmtInrPdf(snap.totals.igstAmount));
        } else {
          drawTotalRow('CGST:', fmtInrPdf(snap.totals.cgstAmount));
          drawTotalRow(doc.isUtgst ? 'UTGST:' : 'SGST:', fmtInrPdf(snap.totals.sgstAmount));
        }
        drawTotalRow('Total GST:', fmtInrPdf(snap.totals.totalTaxAmount));
      }
      drawHLine(y + 6, 0.8);
      y -= 4;
      drawTotalRow(
        doc.documentType === 'credit_note' ? 'Credit Note Total:' : 'Grand Total:',
        fmtInrPdf(snap.totals.grandTotalAmount),
        true,
      );

      // Amount in Words & Declaration
      y -= 4;
      ensureSpace(60);
      for (const line of wrapText(`Amount in Words: ${snap.totals.amountInWords}`, 88)) {
        drawText(line, marginX, y, 8.5, true);
        y -= 11;
      }

      if (snap.tcsSummary && snap.tcsSummary.tcsTotal > 0) {
        drawText(
          `ECO Section 52 TCS (${snap.tcsSummary.tcsRatePercent}%): ${fmtInrPdf(snap.tcsSummary.tcsTotal)} (CGST ${fmtMoney(snap.tcsSummary.tcsCgst)}, SGST ${fmtMoney(snap.tcsSummary.tcsSgst)}, IGST ${fmtMoney(snap.tcsSummary.tcsIgst)})`,
          marginX,
          y,
          7.5,
          false,
        );
        y -= 11;
      }

      for (const note of snap.notes || []) {
        for (const line of wrapText(`Note: ${note}`, 90)) {
          ensureSpace(12);
          drawText(line, marginX, y, 7.5, false);
          y -= 10;
        }
      }

      y -= 6;
      drawText(
        `Electronically generated document | Integrity Hash: ${doc.contentHash.slice(0, 24)}...`,
        marginX,
        Math.max(28, y),
        7.5,
        false,
      );

      // Serialize PDF 1.4
      const objects: string[] = [];
      const pageObjectIds: number[] = [];

      objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
      objects.push('');
      objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
      objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');

      let nextObjId = 5;
      for (const pageOps of pages) {
        const contentStream = pageOps.join('\n');
        const contentObjId = nextObjId++;
        const pageObjId = nextObjId++;
        const len = Buffer.byteLength(contentStream, 'utf8');

        objects.push(
          `${contentObjId} 0 obj\n<< /Length ${len} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
        );
        objects.push(
          `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
        );
        pageObjectIds.push(pageObjId);
      }

      objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`;

      const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'utf8')];
      const offsets: number[] = [0];
      let currentOffset = chunks[0].length;

      for (const objStr of objects) {
        offsets.push(currentOffset);
        const buf = Buffer.from(objStr, 'utf8');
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

    renderHtml(doc: DocumentDTO): string {
      const snap = doc.snapshotData;
      const itemRows = (snap.items || [])
        .map(
          (item) => `
          <tr>
            <td>${item.lineNumber}</td>
            <td>
              <div class="item-name">${escapeHtml(item.description)}</div>
              ${item.variantLabel ? `<small>${escapeHtml(item.variantLabel)}</small>` : ''}
              ${item.sku ? `<small>SKU: ${escapeHtml(item.sku)}</small>` : ''}
            </td>
            <td>${escapeHtml(item.hsnCode || '-')}</td>
            <td class="num">${item.quantity}</td>
            <td class="num">&#8377;${fmtMoney(item.taxableAmount)}</td>
            <td class="num">${Number(item.gstRate || 0)}%</td>
            ${
              doc.isInterState
                ? `<td class="num">&#8377;${fmtMoney(item.igstAmount)}</td>`
                : `<td class="num">&#8377;${fmtMoney(item.cgstAmount)}</td><td class="num">&#8377;${fmtMoney(item.sgstAmount)}</td>`
            }
            <td class="num"><strong>&#8377;${fmtMoney(item.lineTotal)}</strong></td>
          </tr>`,
        )
        .join('');

      const packagesHtml = (snap.packages || [])
        .map(
          (pkg) => `
          <div class="pkg">
            <div class="pkg-head">
              <strong>${escapeHtml(pkg.shopName)} (${escapeHtml(pkg.sellerOrderNumber)})</strong>
              <span>${pkg.sellerGstin ? `GSTIN: ${escapeHtml(pkg.sellerGstin)}` : 'Unregistered / Composition'}</span>
            </div>
            <ul>
              ${pkg.items
                .map(
                  (it) =>
                    `<li><span>${escapeHtml(it.productName)} &times; ${it.quantity}</span><span>&#8377;${fmtMoney(it.lineTotal)}</span></li>`,
                )
                .join('')}
            </ul>
          </div>`,
        )
        .join('');

      return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(doc.documentNumber)} - ${escapeHtml(snap.title)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; max-width: 900px; margin: 24px auto; padding: 24px; background: #fff; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px; }
    .hdr h1 { margin: 0; font-size: 20px; letter-spacing: 0.3px; }
    .hdr .sub { font-size: 12px; color: #475569; margin-top: 4px; }
    .hdr .meta { text-align: right; font-size: 12px; line-height: 1.5; }
    .banner { background: #fef3c7; border: 1px solid #f59e0b; padding: 8px 12px; border-radius: 6px; font-size: 12px; margin-bottom: 14px; }
    .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 16px; font-size: 12.5px; line-height: 1.5; }
    .party-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; }
    .party-box h3 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; color: #64748b; letter-spacing: 0.5px; }
    .strip { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 12px; font-size: 12px; margin-bottom: 16px; display: flex; flex-wrap: wrap; gap: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 16px; }
    th { background: #f1f5f9; text-align: left; padding: 8px; border-bottom: 1px solid #cbd5e1; font-size: 11px; text-transform: uppercase; }
    td { padding: 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th.num, td.num { text-align: right; }
    small { display: block; color: #64748b; font-size: 11px; }
    .pkg { border: 1px solid #cbd5e1; border-radius: 6px; margin-bottom: 10px; overflow: hidden; font-size: 12.5px; }
    .pkg-head { background: #f8fafc; padding: 8px 12px; display: flex; justify-content: space-between; border-bottom: 1px solid #e2e8f0; }
    .pkg ul { list-style: none; margin: 0; padding: 8px 12px; }
    .pkg li { display: flex; justify-content: space-between; padding: 3px 0; }
    .totals { width: 320px; margin-left: auto; font-size: 12.5px; }
    .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
    .totals .grand { font-weight: bold; font-size: 14.5px; border-top: 2px solid #0f172a; margin-top: 6px; padding-top: 8px; }
    .words { margin-top: 14px; font-size: 12px; font-weight: bold; }
    .notes { margin-top: 10px; font-size: 11px; color: #475569; line-height: 1.5; }
    .hash { margin-top: 18px; padding-top: 10px; border-top: 1px dashed #cbd5e1; font-size: 10.5px; color: #64748b; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1>${escapeHtml(snap.title)}</h1>
      ${snap.subtitle ? `<div class="sub">${escapeHtml(snap.subtitle)}</div>` : ''}
    </div>
    <div class="meta">
      <div><strong>Document #:</strong> ${escapeHtml(doc.documentNumber)}</div>
      <div><strong>Issued Date:</strong> ${escapeHtml(fmtDate(doc.issuedAt))}</div>
      <div><strong>Financial Year:</strong> FY ${escapeHtml(formatFinancialYearDisplay(doc.financialYear))}</div>
    </div>
  </div>
  ${
    doc.documentType === 'credit_note' && snap.originalDocumentNumber
      ? `<div class="banner"><strong>Credit Note Reference:</strong> Original Invoice ${escapeHtml(snap.originalDocumentNumber)} (${escapeHtml(fmtDate(snap.originalDocumentDate))}) &mdash; Reason: ${escapeHtml(snap.refundReason || 'Refund / Return')}</div>`
      : ''
  }
  <div class="parties">
    <div class="party-box">
      <h3>${doc.issuerType === 'shop' ? 'Sold By (Supplier)' : 'Issued By'}</h3>
      <div><strong>${escapeHtml(snap.issuer.legalName || snap.issuer.name)}</strong></div>
      ${snap.issuer.gstin ? `<div>GSTIN: <strong>${escapeHtml(snap.issuer.gstin)}</strong></div>` : ''}
      ${snap.issuer.pan ? `<div>PAN: ${escapeHtml(snap.issuer.pan)}</div>` : ''}
      ${snap.issuer.stateCode ? `<div>State: ${escapeHtml(snap.issuer.state || '-')} (${escapeHtml(snap.issuer.stateCode)})</div>` : ''}
      ${(snap.issuer.addressLines || []).map((l) => `<div>${escapeHtml(l)}</div>`).join('')}
    </div>
    <div class="party-box">
      <h3>Billed To / Recipient</h3>
      <div><strong>${escapeHtml(snap.recipient.legalName || snap.recipient.name)}</strong></div>
      ${snap.recipient.gstin ? `<div>Buyer GSTIN: <strong>${escapeHtml(snap.recipient.gstin)}</strong></div>` : ''}
      ${(snap.recipient.addressLines || []).map((l) => `<div>${escapeHtml(l)}</div>`).join('')}
      ${snap.recipient.phone ? `<div>Phone: ${escapeHtml(snap.recipient.phone)}</div>` : ''}
    </div>
  </div>
  <div class="strip">
    ${snap.orderNumber ? `<span><strong>Order #:</strong> ${escapeHtml(snap.orderNumber)}</span>` : ''}
    ${snap.sellerOrderNumber ? `<span><strong>Package #:</strong> ${escapeHtml(snap.sellerOrderNumber)}</span>` : ''}
    ${snap.paymentMethod ? `<span><strong>Payment:</strong> ${escapeHtml(snap.paymentMethod.toUpperCase())}</span>` : ''}
    ${snap.gatewayPaymentId ? `<span><strong>Txn Ref:</strong> ${escapeHtml(snap.gatewayPaymentId)}</span>` : ''}
    ${
      snap.placeOfSupplyState || snap.placeOfSupplyCode
        ? `<span><strong>Place of Supply:</strong> ${escapeHtml(snap.placeOfSupplyState || '-')} (${escapeHtml(snap.placeOfSupplyCode || '-')}) &mdash; ${doc.isInterState ? 'Inter-State' : 'Intra-State'}</span>`
        : ''
    }
  </div>
  ${
    (snap.items || []).length > 0
      ? `<table>
      <thead>
        <tr>
          <th>#</th>
          <th>Description</th>
          <th>HSN</th>
          <th class="num">Qty</th>
          <th class="num">Taxable</th>
          <th class="num">GST%</th>
          ${
            doc.isInterState
              ? '<th class="num">IGST</th>'
              : `<th class="num">CGST</th><th class="num">${doc.isUtgst ? 'UTGST' : 'SGST'}</th>`
          }
          <th class="num">Total</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>`
      : packagesHtml
  }
  <div class="totals">
    ${
      snap.totals.discountAmount > 0 && snap.totals.subtotalAmount > 0
        ? `<div><span>Item Subtotal</span><span>&#8377;${fmtMoney(snap.totals.subtotalAmount)}</span></div>
           <div><span>Discount</span><span>-&#8377;${fmtMoney(snap.totals.discountAmount)}</span></div>`
        : ''
    }
    <div><span>Taxable Value</span><span>&#8377;${fmtMoney(snap.totals.taxableAmount)}</span></div>
    ${
      snap.totals.shippingAmount > 0
        ? `<div><span>${
            ['seller_tax_invoice', 'seller_bill_of_supply', 'seller_retail_invoice'].includes(doc.documentType)
              ? 'Shipping (Included in Items)'
              : doc.documentType === 'refund_receipt'
                ? 'Shipping Refund (Included)'
                : 'Shipping / Delivery'
          }</span><span>&#8377;${fmtMoney(snap.totals.shippingAmount)}</span></div>`
        : ''
    }
    ${
      doc.isGstApplicable
        ? doc.isInterState
          ? `<div><span>IGST</span><span>&#8377;${fmtMoney(snap.totals.igstAmount)}</span></div>`
          : `<div><span>CGST</span><span>&#8377;${fmtMoney(snap.totals.cgstAmount)}</span></div>
             <div><span>${doc.isUtgst ? 'UTGST' : 'SGST'}</span><span>&#8377;${fmtMoney(snap.totals.sgstAmount)}</span></div>`
        : ''
    }
    <div class="grand"><span>${doc.documentType === 'credit_note' ? 'Credit Note Total' : 'Grand Total'}</span><span>&#8377;${fmtMoney(snap.totals.grandTotalAmount)}</span></div>
  </div>
  <div class="words">Amount in Words: ${escapeHtml(snap.totals.amountInWords)}</div>
  ${
    (snap.notes || []).length > 0
      ? `<div class="notes">${(snap.notes || []).map((n) => `<div>&bull; ${escapeHtml(n)}</div>`).join('')}</div>`
      : ''
  }
  <div class="hash">Electronically generated by Deeda-Mart &bull; Integrity SHA-256: ${escapeHtml(doc.contentHash)}</div>
</body>
</html>`;
    },
  };
};
