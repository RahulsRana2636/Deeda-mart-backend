import type {
  CourierCode,
  ServiceType,
  ShipmentStatus,
} from '../../domain/entities/Shipment.js';
import type {
  CourierRateQuoteDTO,
  ShipmentDimensionsDTO,
} from '../dto/ShipmentDTO.js';

export interface CalculateRatesInput {
  originLocation?: string | null;
  destinationPostalCode: string;
  destinationState: string;
  weightGrams: number;
  isCod: boolean;
  codAmount: number;
}

export interface ProviderCreateShipmentInput {
  sellerOrderId: string;
  sellerOrderNumber: string;
  courierCode: CourierCode;
  serviceType: ServiceType;
  destinationPostalCode: string;
  destinationCity: string;
  destinationState: string;
  weightGrams: number;
  dimensionsCm: ShipmentDimensionsDTO;
  isCod: boolean;
  codAmount: number;
}

export interface ProviderShipmentResult {
  provider: string;
  providerShipmentId: string;
  providerOrderId: string;
  courierCode: CourierCode;
  courierName: string;
  serviceType: ServiceType;
  trackingNumber: string;
  trackingUrl: string;
  shippingCost: number;
  estimatedDeliveryAt: string;
  metadata?: Record<string, unknown>;
}

export interface ProviderSchedulePickupInput {
  shipmentId: string;
  trackingNumber: string;
  courierCode: CourierCode;
  pickupDate?: string;
  pickupSlot?: string;
}

export interface ProviderPickupResult {
  pickupScheduledAt: string;
  pickupSlot: string;
  pickupToken: string;
  description: string;
}

export interface ProviderCancelInput {
  trackingNumber: string;
  courierCode: CourierCode;
  reason?: string;
}

export interface ParsedCourierWebhookEvent {
  provider: string;
  providerEventId: string;
  eventType: string;
  trackingNumber: string;
  newStatus: ShipmentStatus;
  location?: string;
  description: string;
  failureReason?: string;
  signatureVerified: boolean;
  rawPayload: Record<string, unknown>;
}

export interface ShippingProviderPort {
  readonly providerCode: string;
  calculateRates(input: CalculateRatesInput): Promise<CourierRateQuoteDTO[]>;
  createShipment(input: ProviderCreateShipmentInput): Promise<ProviderShipmentResult>;
  schedulePickup(input: ProviderSchedulePickupInput): Promise<ProviderPickupResult>;
  cancelShipment(input: ProviderCancelInput): Promise<{ cancelled: boolean; reason?: string }>;
  verifyAndParseWebhook(params: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
    parsedBody: unknown;
  }): Promise<ParsedCourierWebhookEvent>;
}
