import crypto from 'node:crypto';
import type {
  CalculateRatesInput,
  ParsedCourierWebhookEvent,
  ProviderCancelInput,
  ProviderCreateShipmentInput,
  ProviderPickupResult,
  ProviderSchedulePickupInput,
  ProviderShipmentResult,
  ShippingProviderPort,
} from '../../application/ports/ShippingProviderPort.js';
import type { CourierRateQuoteDTO } from '../../application/dto/ShipmentDTO.js';
import {
  SUPPORTED_COURIERS,
  isValidShipmentStatus,
  validateCourierAndService,
  type CourierCode,
  type ServiceType,
} from '../../domain/entities/Shipment.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface MockShippingProviderConfig {
  frontendUrl: string;
  webhookSecret?: string;
}

function generateAwbNumber(prefix: string): string {
  const randomDigits = crypto.randomInt(100000000, 999999999);
  const checkChar = String.fromCharCode(65 + crypto.randomInt(0, 26));
  return `${prefix}${randomDigits}${checkChar}`;
}

function computeEtaDays(
  courierBaseDays: number,
  serviceType: ServiceType,
  postalCode: string,
): number {
  const cleanPin = (postalCode || '').trim();
  const isMetroPin = /^[1456]/.test(cleanPin);
  let days = courierBaseDays;

  if (serviceType === 'same_day') {
    days = 1;
  } else if (serviceType === 'express') {
    days = Math.max(1, courierBaseDays - 1);
  } else {
    days = courierBaseDays + 1;
  }

  if (!isMetroPin && serviceType !== 'same_day') {
    days += 1;
  }

  return Math.max(1, days);
}

function computeRateInr(
  baseRate: number,
  expressMultiplier: number,
  serviceType: ServiceType,
  weightGrams: number,
  isCod: boolean,
): number {
  const weightSlabs = Math.max(1, Math.ceil(weightGrams / 500));
  const weightFee = (weightSlabs - 1) * 20;
  const serviceMultiplier =
    serviceType === 'same_day' ? expressMultiplier * 1.4 : serviceType === 'express' ? expressMultiplier : 1;
  const codFee = isCod ? 25 : 0;

  return Math.round((baseRate + weightFee) * serviceMultiplier + codFee);
}

export const createMockShippingProvider = (cfg: MockShippingProviderConfig): ShippingProviderPort => {
  const baseUrl = (cfg.frontendUrl || 'http://localhost:3000').replace(/\/+$/, '');
  const webhookSecret = (cfg.webhookSecret || 'dev_shipping_webhook_secret').trim();

  return {
    providerCode: 'mock',

    async calculateRates(input: CalculateRatesInput): Promise<CourierRateQuoteDTO[]> {
      const quotes: CourierRateQuoteDTO[] = [];
      const nowMs = Date.now();

      for (const courier of Object.values(SUPPORTED_COURIERS)) {
        for (const serviceType of courier.supportedServices) {
          const estimatedDays = computeEtaDays(
            courier.baseEtaDays,
            serviceType,
            input.destinationPostalCode,
          );
          const estimatedChargeInr = computeRateInr(
            courier.baseRateInr,
            courier.expressMultiplier,
            serviceType,
            input.weightGrams,
            input.isCod,
          );

          quotes.push({
            provider: 'mock',
            courierCode: courier.code,
            courierName: courier.name,
            serviceType,
            estimatedChargeInr,
            estimatedDays,
            estimatedDeliveryAt: new Date(
              nowMs + estimatedDays * 24 * 60 * 60 * 1000,
            ).toISOString(),
            tagline: courier.tagline,
          });
        }
      }

      return quotes.sort((a, b) => a.estimatedChargeInr - b.estimatedChargeInr);
    },

    async createShipment(input: ProviderCreateShipmentInput): Promise<ProviderShipmentResult> {
      const { courier, service } = validateCourierAndService(input.courierCode, input.serviceType);
      const trackingNumber = generateAwbNumber(courier.awbPrefix);
      const estimatedDays = computeEtaDays(
        courier.baseEtaDays,
        service,
        input.destinationPostalCode,
      );
      const shippingCost = computeRateInr(
        courier.baseRateInr,
        courier.expressMultiplier,
        service,
        input.weightGrams,
        input.isCod,
      );

      return {
        provider: 'mock',
        providerShipmentId: `MOCK-SHP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        providerOrderId: `MOCK-ORD-${input.sellerOrderNumber}`,
        courierCode: courier.code,
        courierName: courier.name,
        serviceType: service,
        trackingNumber,
        trackingUrl: `${baseUrl}/track/${trackingNumber}`,
        shippingCost,
        estimatedDeliveryAt: new Date(
          Date.now() + estimatedDays * 24 * 60 * 60 * 1000,
        ).toISOString(),
        metadata: {
          simulated: true,
          estimatedDays,
          destinationCity: input.destinationCity,
          destinationState: input.destinationState,
        },
      };
    },

    async schedulePickup(input: ProviderSchedulePickupInput): Promise<ProviderPickupResult> {
      const defaultDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const parsedDate = input.pickupDate ? new Date(input.pickupDate) : defaultDate;
      if (isNaN(parsedDate.getTime())) {
        throw new ValidationError('Invalid pickup date format.');
      }

      const slot = (input.pickupSlot || '10:00 AM - 02:00 PM').trim();
      const token = `PKP-${crypto.randomInt(100000, 999999)}`;
      const courierName =
        SUPPORTED_COURIERS[input.courierCode as CourierCode]?.name || input.courierCode;

      return {
        pickupScheduledAt: parsedDate.toISOString(),
        pickupSlot: slot,
        pickupToken: token,
        description: `${courierName} pickup scheduled for ${parsedDate.toISOString().slice(0, 10)} (${slot}). Pickup Token: ${token}`,
      };
    },

    async cancelShipment(input: ProviderCancelInput): Promise<{ cancelled: boolean; reason?: string }> {
      return {
        cancelled: true,
        reason: input.reason || `Mock shipment ${input.trackingNumber} cancelled with ${input.courierCode}`,
      };
    },

    async verifyAndParseWebhook({ headers, rawBody, parsedBody }): Promise<ParsedCourierWebhookEvent> {
      const sigHeader =
        (headers['x-mock-shipping-signature'] || headers['x-shipping-signature'] || '') as string;

      let signatureVerified = false;
      if (sigHeader && webhookSecret) {
        const expected = crypto
          .createHmac('sha256', webhookSecret)
          .update(rawBody || JSON.stringify(parsedBody || {}))
          .digest('hex');
        signatureVerified = sigHeader.trim() === expected || sigHeader.trim() === webhookSecret;
      }

      const body = (parsedBody || {}) as Record<string, any>;
      const trackingNumber = String(body.trackingNumber || body.awb || '').trim();
      const rawStatus = String(body.status || '').trim().toLowerCase();
      const eventId = String(body.eventId || `mock-evt-${crypto.randomUUID()}`).trim();

      if (!trackingNumber) {
        throw new ValidationError('Webhook payload must include trackingNumber (or awb).');
      }
      if (!isValidShipmentStatus(rawStatus)) {
        throw new ValidationError(`Unsupported shipment webhook status: ${rawStatus}`);
      }

      return {
        provider: 'mock',
        providerEventId: eventId,
        eventType: String(body.eventType || `shipment.${rawStatus}`),
        trackingNumber,
        newStatus: rawStatus,
        location: body.location ? String(body.location) : undefined,
        description: String(
          body.description || `Courier webhook reported status: ${rawStatus.replace(/_/g, ' ')}`,
        ),
        failureReason: body.failureReason ? String(body.failureReason) : undefined,
        signatureVerified,
        rawPayload: body,
      };
    },
  };
};
