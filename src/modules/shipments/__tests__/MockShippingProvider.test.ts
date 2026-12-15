import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createMockShippingProvider } from '../infrastructure/providers/MockShippingProvider.js';
import { ValidationError } from '../../../shared/errors/DomainErrors.js';

describe('Phase 7: MockShippingProvider', () => {
  const provider = createMockShippingProvider({
    frontendUrl: 'http://localhost:3000/',
    webhookSecret: 'test_secret_123',
  });

  it('calculates simulated courier rate quotes sorted by price', async () => {
    const quotes = await provider.calculateRates({
      originLocation: 'Mumbai',
      destinationPostalCode: '110001',
      destinationState: 'Delhi',
      weightGrams: 1200,
      isCod: true,
      codAmount: 1499,
    });

    assert.ok(quotes.length >= 10);
    for (let i = 1; i < quotes.length; i++) {
      assert.ok(quotes[i].estimatedChargeInr >= quotes[i - 1].estimatedChargeInr);
    }
    assert.ok(quotes.some((q) => q.courierCode === 'delhivery'));
    assert.ok(quotes.some((q) => q.courierCode === 'bluedart'));
  });

  it('creates shipment with courier-prefixed AWB tracking number and tracking URL', async () => {
    const res = await provider.createShipment({
      sellerOrderId: 'so-1',
      sellerOrderNumber: 'ORD-001-S01',
      courierCode: 'bluedart',
      serviceType: 'express',
      destinationPostalCode: '560001',
      destinationCity: 'Bengaluru',
      destinationState: 'Karnataka',
      weightGrams: 750,
      dimensionsCm: { length: 20, width: 15, height: 10 },
      isCod: false,
      codAmount: 0,
    });

    assert.equal(res.provider, 'mock');
    assert.equal(res.courierCode, 'bluedart');
    assert.equal(res.courierName, 'Blue Dart');
    assert.match(res.trackingNumber, /^BD\d{9}[A-Z]$/);
    assert.equal(res.trackingUrl, `http://localhost:3000/track/${res.trackingNumber}`);
    assert.ok(Date.parse(res.estimatedDeliveryAt) > Date.now());
  });

  it('schedules pickup with confirmation token and slot', async () => {
    const res = await provider.schedulePickup({
      shipmentId: 'shp-1',
      trackingNumber: 'DLV123456789A',
      courierCode: 'delhivery',
      pickupSlot: '02:00 PM - 06:00 PM',
    });

    assert.equal(res.pickupSlot, '02:00 PM - 06:00 PM');
    assert.match(res.pickupToken, /^PKP-\d{6}$/);
    assert.match(res.description, /Delhivery pickup scheduled/);
  });

  it('verifies HMAC webhook signature and rejects missing trackingNumber', async () => {
    const payload = {
      eventId: 'evt-1',
      trackingNumber: 'DLV123456789A',
      status: 'in_transit',
      location: 'Delhi Hub',
    };
    const rawBody = JSON.stringify(payload);
    const sig = crypto.createHmac('sha256', 'test_secret_123').update(rawBody).digest('hex');

    const parsed = await provider.verifyAndParseWebhook({
      headers: { 'x-mock-shipping-signature': sig },
      rawBody,
      parsedBody: payload,
    });

    assert.equal(parsed.signatureVerified, true);
    assert.equal(parsed.newStatus, 'in_transit');
    assert.equal(parsed.location, 'Delhi Hub');

    await assert.rejects(
      () =>
        provider.verifyAndParseWebhook({
          headers: {},
          rawBody: '{}',
          parsedBody: { status: 'in_transit' },
        }),
      (err) => err instanceof ValidationError,
    );
  });
});
