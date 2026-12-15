import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ShippingLabelService } from '../infrastructure/services/ShippingLabelService.js';
import type { ShipmentDTO } from '../application/dto/ShipmentDTO.js';

describe('Phase 7: ShippingLabelService', () => {
  const sampleShipment: ShipmentDTO = {
    id: 'shp-123',
    shipmentNumber: 'SHP-20261206-ABCD1234',
    orderId: 'ord-1',
    orderNumber: 'ORD-20261206-1111',
    sellerOrderId: 'so-1',
    sellerOrderNumber: 'ORD-20261206-1111-S01',
    shopId: 'shop-1',
    sellerId: 'seller-1',
    shopName: 'Deeda Electronics',
    shopLocation: 'Mumbai, MH',
    provider: 'mock',
    courierCode: 'delhivery',
    courierName: 'Delhivery',
    serviceType: 'express',
    trackingNumber: 'DLV987654321Z',
    trackingUrl: 'http://localhost:3000/track/DLV987654321Z',
    status: 'label_created',
    shippingCost: 75,
    weightGrams: 850,
    dimensionsCm: { length: 24, width: 18, height: 12 },
    isCod: true,
    codAmount: 1499,
    estimatedDeliveryAt: new Date(Date.now() + 3 * 86400000).toISOString(),
    deliveryAttempts: 0,
    maxDeliveryAttempts: 3,
    customerName: 'Aarav Sharma',
    shippingAddressSnapshot: {
      id: 'addr-1',
      recipientName: 'Aarav Sharma',
      phone: '9876543210',
      houseBuilding: 'Flat 402, Lotus Heights',
      street: 'MG Road',
      landmark: 'Near Metro Station',
      locality: 'Indiranagar',
      village: null,
      city: 'Bengaluru',
      district: 'Bengaluru Urban',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
    },
    items: [
      {
        id: 'si-1',
        orderItemId: 'oi-1',
        productId: 'prod-1',
        productName: 'Wireless Mechanical Keyboard',
        quantity: 1,
      },
    ],
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  it('renders a valid PDF 1.4 binary buffer with AWB and COD details', () => {
    const pdf = ShippingLabelService.renderPdf(sampleShipment);
    const pdfStr = pdf.toString('utf8');

    assert.ok(pdfStr.startsWith('%PDF-1.4\n'));
    assert.ok(pdfStr.trimEnd().endsWith('%%EOF'));
    assert.match(pdfStr, /DLV987654321Z/);
    assert.match(pdfStr, /COD: INR 1499/);
    assert.match(pdfStr, /Aarav Sharma/);
    assert.match(pdfStr, /Wireless Mechanical Keyboard/);
  });

  it('renders escaped HTML shipping label with SVG barcode', () => {
    const html = ShippingLabelService.renderHtml({
      ...sampleShipment,
      shopName: '<script>alert(1)</script>Store',
    });

    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;Store/);
    assert.match(html, /<svg viewBox=/);
    assert.match(html, /DLV987654321Z/);
  });
});
