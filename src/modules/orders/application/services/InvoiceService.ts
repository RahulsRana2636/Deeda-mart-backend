import type { OrderDTO } from '../dto/OrderDTO.js';

export interface InvoicePackageItemDTO {
  productName: string;
  productSku: string | null;
  variantLabel: string | null;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  taxAmount: number;
  lineTotal: number;
}

export interface InvoicePackageDTO {
  sellerOrderNumber: string;
  shopName: string;
  shopLocation: string | null;
  status: string;
  subtotal: number;
  shippingTotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  items: InvoicePackageItemDTO[];
}

export interface OrderInvoiceDTO {
  invoiceNumber: string;
  orderId: string;
  orderNumber: string;
  issuedAt: string;
  orderDate: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  paymentReference: string | null;
  paidAt: string | null;
  currency: string;
  customer: {
    name: string;
    phone: string | null;
    addressLines: string[];
  };
  packages: InvoicePackageDTO[];
  totals: {
    subtotal: number;
    productDiscountTotal?: number;
    promotionDiscountTotal?: number;
    couponDiscountTotal?: number;
    loyaltyDiscountTotal?: number;
    loyaltyPointsRedeemed?: number;
    couponCode?: string | null;
    discountTotal: number;
    shippingTotal: number;
    taxTotal: number;
    grandTotal: number;
  };
}

function formatPaymentMethodText(method?: string | null): string {
  switch ((method || '').toLowerCase()) {
    case 'cod':
      return 'Cash on Delivery (COD)';
    case 'card':
      return 'Card';
    case 'upi':
      return 'UPI';
    case 'netbanking':
      return 'Net Banking';
    case 'wallet':
      return 'Wallet';
    case 'emi':
      return 'EMI';
    default:
      return 'Online Payment';
  }
}

function formatPaymentStatusText(status: string, method?: string | null): string {
  if (status === 'unpaid' && (method || '').toLowerCase() === 'cod') {
    return 'Pay on Delivery';
  }
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatInrForPdf(amount: number): string {
  return `INR ${Number(amount || 0).toFixed(2)}`;
}

function formatDateText(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toISOString().slice(0, 10);
}

function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function escapeHtml(input: string): string {
  return input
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

/**
 * Pure TypeScript Order Invoice builder supporting structured JSON, print-ready HTML,
 * and zero-dependency standard PDF 1.4 binary rendering.
 */
export const InvoiceService = {
  buildInvoiceData(order: OrderDTO): OrderInvoiceDTO {
    const addr = order.shippingAddressSnapshot;
    const addressLines: string[] = [];
    if (addr) {
      if (addr.houseBuilding) addressLines.push(addr.houseBuilding);
      if (addr.street) addressLines.push(addr.street);
      const localityLine = [addr.locality, addr.landmark].filter(Boolean).join(', ');
      if (localityLine) addressLines.push(localityLine);
      const cityState = `${addr.city}${addr.district ? `, ${addr.district}` : ''}, ${addr.state} - ${addr.postalCode}`;
      addressLines.push(cityState);
      if (addr.country) addressLines.push(addr.country);
    }

    const packages: InvoicePackageDTO[] = (order.sellerOrders || []).map((so) => ({
      sellerOrderNumber: so.sellerOrderNumber,
      shopName: so.shopDetails?.name || so.shopNameSnapshot,
      shopLocation: so.shopDetails?.location || null,
      status: so.status,
      subtotal: so.subtotal,
      shippingTotal: so.shippingTotal,
      discountTotal: so.discountTotal,
      taxTotal: so.taxTotal,
      totalAmount: so.totalAmount,
      items: (so.items || []).map((item) => {
        const variantEntries = Object.entries(item.selectedVariant || {}).filter(
          ([, v]) => v !== undefined && v !== null && String(v).trim() !== '',
        );
        return {
          productName: item.productName,
          productSku: item.productSku || null,
          variantLabel:
            variantEntries.length > 0
              ? variantEntries.map(([k, v]) => `${k}: ${String(v)}`).join(', ')
              : null,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discountAmount: item.discountAmount,
          taxAmount: item.taxAmount || 0,
          lineTotal: item.lineTotal,
        };
      }),
    }));

    return {
      invoiceNumber: `INV-${order.orderNumber}`,
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      issuedAt: new Date().toISOString(),
      orderDate: order.createdAt,
      orderStatus: order.status,
      paymentStatus: formatPaymentStatusText(order.paymentStatus, order.paymentMethod),
      paymentMethod: formatPaymentMethodText(order.paymentMethod),
      paymentReference:
        order.paymentDetails?.gatewayPaymentId ||
        order.paymentDetails?.refundId ||
        null,
      paidAt: order.paymentDetails?.paidAt || null,
      currency: order.currency || 'INR',
      customer: {
        name: addr?.recipientName || order.customerName || 'Customer',
        phone: addr?.phone || order.customerPhone || null,
        addressLines,
      },
      packages,
      totals: {
        subtotal: order.subtotal,
        productDiscountTotal: order.productDiscountTotal ?? 0,
        promotionDiscountTotal: order.promotionDiscountTotal ?? 0,
        couponDiscountTotal: order.couponDiscountTotal ?? 0,
        loyaltyDiscountTotal: order.loyaltyDiscountTotal ?? 0,
        loyaltyPointsRedeemed: order.loyaltyPointsRedeemed ?? 0,
        couponCode: order.couponCodeSnapshot ?? order.couponSnapshot?.code ?? null,
        discountTotal: order.discountTotal,
        shippingTotal: order.shippingTotal,
        taxTotal: order.taxTotal,
        grandTotal: order.grandTotal,
      },
    };
  },

  renderPdf(invoice: OrderInvoiceDTO): Buffer {
    interface DrawOp {
      x: number;
      y: number;
      size: number;
      bold?: boolean;
      text: string;
    }

    const pages: DrawOp[][] = [];
    let currentOps: DrawOp[] = [];
    let y = 790;
    const minY = 55;

    const pushPage = () => {
      currentOps = [];
      pages.push(currentOps);
      y = 790;
    };

    const ensureSpace = (needed: number) => {
      if (y - needed < minY) {
        pushPage();
      }
    };

    const drawLine = (text: string, x: number, size = 10, bold = false, step = 15) => {
      ensureSpace(step);
      currentOps.push({ x, y, size, bold, text });
      y -= step;
    };

    const drawDivider = (step = 12) => {
      drawLine('--------------------------------------------------------------------------------', 45, 9, false, step);
    };

    pushPage();

    // Header
    drawLine('DEEDA-MART - TAX INVOICE & ORDER RECEIPT', 45, 16, true, 22);
    drawLine(`Invoice Number: ${invoice.invoiceNumber}`, 45, 10, true, 14);
    drawLine(`Order Number: #${invoice.orderNumber}`, 45, 10, false, 14);
    drawLine(`Order Date: ${formatDateText(invoice.orderDate)}   |   Issued: ${formatDateText(invoice.issuedAt)}`, 45, 10, false, 16);
    drawDivider();

    // Customer & Payment Info
    drawLine('BILLED / SHIPPED TO:', 45, 10, true, 14);
    drawLine(invoice.customer.name, 45, 10, true, 14);
    for (const line of invoice.customer.addressLines) {
      for (const wrapped of wrapText(line, 72)) {
        drawLine(wrapped, 45, 9, false, 13);
      }
    }
    if (invoice.customer.phone) {
      drawLine(`Phone: ${invoice.customer.phone}`, 45, 9, false, 15);
    }

    drawLine(
      `Payment Method: ${invoice.paymentMethod}   |   Payment Status: ${invoice.paymentStatus}`,
      45,
      10,
      false,
      14,
    );
    if (invoice.paymentReference) {
      drawLine(`Payment Reference: ${invoice.paymentReference}`, 45, 9, false, 14);
    }
    drawDivider();

    // Packages & Items
    for (const pkg of invoice.packages) {
      ensureSpace(45);
      const shopHeader = `Seller Package: ${pkg.shopName}${pkg.shopLocation ? ` (${pkg.shopLocation})` : ''}  [${pkg.sellerOrderNumber}]`;
      for (const wrapped of wrapText(shopHeader, 78)) {
        drawLine(wrapped, 45, 10, true, 14);
      }

      drawLine('Item                                          Qty       Unit        Total', 45, 9, true, 14);
      for (const item of pkg.items) {
        const namePart = item.variantLabel
          ? `${item.productName} (${item.variantLabel})`
          : item.productName;
        const wrappedNames = wrapText(namePart, 42);
        const firstLine = wrappedNames[0].padEnd(44, ' ');
        const qtyStr = String(item.quantity).padStart(4, ' ');
        const unitStr = formatInrForPdf(item.unitPrice).padStart(12, ' ');
        const totalStr = formatInrForPdf(item.lineTotal).padStart(12, ' ');

        drawLine(`${firstLine} ${qtyStr} ${unitStr} ${totalStr}`, 45, 9, false, 13);
        for (let i = 1; i < wrappedNames.length; i++) {
          drawLine(`  ${wrappedNames[i]}`, 45, 9, false, 12);
        }
        if (item.productSku) {
          drawLine(`  SKU: ${item.productSku}`, 45, 8, false, 11);
        }
      }

      drawLine(
        `Package Subtotal: ${formatInrForPdf(pkg.subtotal)}  |  Shipping: ${formatInrForPdf(pkg.shippingTotal)}  |  Package Total: ${formatInrForPdf(pkg.totalAmount)}`,
        45,
        9,
        true,
        18,
      );
    }

    drawDivider();
    ensureSpace(85);
    drawLine('ORDER TOTALS', 45, 11, true, 16);
    drawLine(`Items Subtotal:  ${formatInrForPdf(invoice.totals.subtotal)}`, 45, 10, false, 14);
    drawLine(`Shipping Fee:    ${formatInrForPdf(invoice.totals.shippingTotal)}`, 45, 10, false, 14);
    if (invoice.totals.discountTotal > 0) {
      const hasBreakdown =
        (invoice.totals.promotionDiscountTotal ?? 0) > 0 ||
        (invoice.totals.couponDiscountTotal ?? 0) > 0 ||
        (invoice.totals.loyaltyDiscountTotal ?? 0) > 0;
      if (hasBreakdown) {
        if ((invoice.totals.productDiscountTotal ?? 0) > 0) {
          drawLine(
            `Product Savings: -${formatInrForPdf(invoice.totals.productDiscountTotal ?? 0)}`,
            45,
            10,
            false,
            14,
          );
        }
        if ((invoice.totals.promotionDiscountTotal ?? 0) > 0) {
          drawLine(
            `Promo Savings:   -${formatInrForPdf(invoice.totals.promotionDiscountTotal ?? 0)}`,
            45,
            10,
            false,
            14,
          );
        }
        if ((invoice.totals.couponDiscountTotal ?? 0) > 0) {
          drawLine(
            `Coupon${invoice.totals.couponCode ? ` (${invoice.totals.couponCode})` : ''}: -${formatInrForPdf(invoice.totals.couponDiscountTotal ?? 0)}`,
            45,
            10,
            false,
            14,
          );
        }
        if ((invoice.totals.loyaltyDiscountTotal ?? 0) > 0) {
          drawLine(
            `Loyalty Points${invoice.totals.loyaltyPointsRedeemed ? ` (${invoice.totals.loyaltyPointsRedeemed} pts)` : ''}: -${formatInrForPdf(invoice.totals.loyaltyDiscountTotal ?? 0)}`,
            45,
            10,
            false,
            14,
          );
        }
      } else {
        drawLine(`Discount:       -${formatInrForPdf(invoice.totals.discountTotal)}`, 45, 10, false, 14);
      }
    }
    if (invoice.totals.taxTotal > 0) {
      drawLine(`Taxes:           ${formatInrForPdf(invoice.totals.taxTotal)}`, 45, 10, false, 14);
    }
    drawLine(`Grand Total:     ${formatInrForPdf(invoice.totals.grandTotal)}`, 45, 12, true, 20);
    drawLine('Thank you for shopping with Deeda-Mart!', 45, 9, false, 14);

    // Serialize minimal valid PDF 1.4 document with Helvetica & Helvetica-Bold
    const objects: string[] = [];
    const pageObjectIds: number[] = [];

    // 1: Catalog, 2: Pages placeholder (filled after generating pages), 3: F1 regular, 4: F2 bold
    objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    objects.push('');
    objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
    objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');

    let nextObjId = 5;
    for (const ops of pages) {
      const contentLines = ops
        .map((op) => {
          const font = op.bold ? '/F2' : '/F1';
          return `BT ${font} ${op.size} Tf 1 0 0 1 ${op.x} ${op.y} Tm (${escapePdfText(op.text)}) Tj ET`;
        })
        .join('\n');

      const contentObjId = nextObjId++;
      const pageObjId = nextObjId++;
      const contentLength = Buffer.byteLength(contentLines, 'utf8');

      objects.push(
        `${contentObjId} 0 obj\n<< /Length ${contentLength} >>\nstream\n${contentLines}\nendstream\nendobj\n`,
      );
      objects.push(
        `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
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

  renderHtml(invoice: OrderInvoiceDTO): string {
    const packagesHtml = invoice.packages
      .map(
        (pkg) => `
      <div class="pkg">
        <div class="pkg-head">
          <strong>Seller: ${escapeHtml(pkg.shopName)}${pkg.shopLocation ? ` (${escapeHtml(pkg.shopLocation)})` : ''}</strong>
          <span>Ref: #${escapeHtml(pkg.sellerOrderNumber)}</span>
        </div>
        <table>
          <thead>
            <tr><th>Product</th><th>Qty</th><th>Unit Price</th><th>Line Total</th></tr>
          </thead>
          <tbody>
            ${pkg.items
              .map(
                (item) => `
              <tr>
                <td>
                  <div>${escapeHtml(item.productName)}</div>
                  ${item.variantLabel ? `<small>${escapeHtml(item.variantLabel)}</small>` : ''}
                  ${item.productSku ? `<small>SKU: ${escapeHtml(item.productSku)}</small>` : ''}
                </td>
                <td>${item.quantity}</td>
                <td>&#8377;${item.unitPrice.toFixed(2)}</td>
                <td>&#8377;${item.lineTotal.toFixed(2)}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>`,
      )
      .join('');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(invoice.invoiceNumber)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; max-width: 820px; margin: 24px auto; padding: 24px; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .meta, .addr { margin-bottom: 18px; font-size: 13px; color: #334155; line-height: 1.5; }
    .pkg { border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 16px; overflow: hidden; }
    .pkg-head { background: #f8fafc; padding: 10px 14px; display: flex; justify-content: space-between; font-size: 13px; border-bottom: 1px solid #cbd5e1; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px 14px; border-bottom: 1px solid #e2e8f0; }
    small { display: block; color: #64748b; }
    .totals { width: 280px; margin-left: auto; font-size: 13px; }
    .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
    .grand { font-weight: bold; font-size: 15px; border-top: 2px solid #0f172a; margin-top: 6px; padding-top: 8px; }
  </style>
</head>
<body>
  <h1>Deeda-Mart Tax Invoice</h1>
  <div class="meta">
    <div><strong>Invoice #:</strong> ${escapeHtml(invoice.invoiceNumber)}</div>
    <div><strong>Order #:</strong> #${escapeHtml(invoice.orderNumber)}</div>
    <div><strong>Order Date:</strong> ${escapeHtml(formatDateText(invoice.orderDate))}</div>
    <div><strong>Payment:</strong> ${escapeHtml(invoice.paymentMethod)} (${escapeHtml(invoice.paymentStatus)})</div>
    ${invoice.paymentReference ? `<div><strong>Payment Ref:</strong> ${escapeHtml(invoice.paymentReference)}</div>` : ''}
  </div>
  <div class="addr">
    <strong>Ship To:</strong><br />
    ${escapeHtml(invoice.customer.name)}<br />
    ${invoice.customer.addressLines.map((l) => escapeHtml(l)).join('<br />')}
    ${invoice.customer.phone ? `<br />Phone: ${escapeHtml(invoice.customer.phone)}` : ''}
  </div>
  ${packagesHtml}
  <div class="totals">
    <div><span>Subtotal</span><span>&#8377;${invoice.totals.subtotal.toFixed(2)}</span></div>
    <div><span>Shipping</span><span>&#8377;${invoice.totals.shippingTotal.toFixed(2)}</span></div>
    ${
      invoice.totals.discountTotal > 0
        ? (invoice.totals.promotionDiscountTotal ?? 0) > 0 ||
          (invoice.totals.couponDiscountTotal ?? 0) > 0 ||
          (invoice.totals.loyaltyDiscountTotal ?? 0) > 0
          ? `${(invoice.totals.productDiscountTotal ?? 0) > 0 ? `<div><span>Product Savings</span><span>-&#8377;${(invoice.totals.productDiscountTotal ?? 0).toFixed(2)}</span></div>` : ''}
             ${(invoice.totals.promotionDiscountTotal ?? 0) > 0 ? `<div><span>Promotional Offers</span><span>-&#8377;${(invoice.totals.promotionDiscountTotal ?? 0).toFixed(2)}</span></div>` : ''}
             ${(invoice.totals.couponDiscountTotal ?? 0) > 0 ? `<div><span>Coupon${invoice.totals.couponCode ? ` (${escapeHtml(invoice.totals.couponCode)})` : ''}</span><span>-&#8377;${(invoice.totals.couponDiscountTotal ?? 0).toFixed(2)}</span></div>` : ''}
             ${(invoice.totals.loyaltyDiscountTotal ?? 0) > 0 ? `<div><span>Loyalty Points${invoice.totals.loyaltyPointsRedeemed ? ` (${invoice.totals.loyaltyPointsRedeemed} pts)` : ''}</span><span>-&#8377;${(invoice.totals.loyaltyDiscountTotal ?? 0).toFixed(2)}</span></div>` : ''}`
          : `<div><span>Discount</span><span>-&#8377;${invoice.totals.discountTotal.toFixed(2)}</span></div>`
        : ''
    }
    ${invoice.totals.taxTotal > 0 ? `<div><span>Taxes</span><span>&#8377;${invoice.totals.taxTotal.toFixed(2)}</span></div>` : ''}
    <div class="grand"><span>Grand Total</span><span>&#8377;${invoice.totals.grandTotal.toFixed(2)}</span></div>
  </div>
</body>
</html>`;
  },
};
