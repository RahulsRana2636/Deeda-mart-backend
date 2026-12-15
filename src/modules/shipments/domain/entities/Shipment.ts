import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type ShipmentStatus =
  | 'label_created'
  | 'pickup_scheduled'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivery_failed'
  | 'delivered'
  | 'rto_initiated'
  | 'rto_delivered'
  | 'cancelled';

export type CourierCode =
  | 'delhivery'
  | 'bluedart'
  | 'dtdc'
  | 'xpressbees'
  | 'ecom_express'
  | 'shadowfax';

export type ServiceType = 'surface' | 'express' | 'same_day';

export type ShippingProviderCode = 'mock' | 'shiprocket' | 'nimbuspost' | 'manual';

export type DeliveryFailureReasonCode =
  | 'CUSTOMER_UNAVAILABLE'
  | 'CUSTOMER_REFUSED'
  | 'ADDRESS_INCOMPLETE'
  | 'COD_NOT_READY'
  | 'PREMISES_CLOSED'
  | 'RESCHEDULE_REQUESTED';

export interface CourierDefinition {
  code: CourierCode;
  name: string;
  awbPrefix: string;
  supportedServices: ServiceType[];
  baseRateInr: number;
  expressMultiplier: number;
  baseEtaDays: number;
  tagline: string;
}

export const SUPPORTED_COURIERS: Record<CourierCode, CourierDefinition> = {
  delhivery: {
    code: 'delhivery',
    name: 'Delhivery',
    awbPrefix: 'DLV',
    supportedServices: ['surface', 'express'],
    baseRateInr: 49,
    expressMultiplier: 1.5,
    baseEtaDays: 4,
    tagline: 'Pan-India surface & air express logistics',
  },
  bluedart: {
    code: 'bluedart',
    name: 'Blue Dart',
    awbPrefix: 'BD',
    supportedServices: ['express', 'surface', 'same_day'],
    baseRateInr: 69,
    expressMultiplier: 1.45,
    baseEtaDays: 2,
    tagline: 'Priority air & metro express courier',
  },
  dtdc: {
    code: 'dtdc',
    name: 'DTDC',
    awbPrefix: 'DTDC',
    supportedServices: ['surface', 'express'],
    baseRateInr: 45,
    expressMultiplier: 1.4,
    baseEtaDays: 5,
    tagline: 'Reliable tier-2 & tier-3 city network',
  },
  xpressbees: {
    code: 'xpressbees',
    name: 'Xpressbees',
    awbPrefix: 'XB',
    supportedServices: ['surface', 'express'],
    baseRateInr: 42,
    expressMultiplier: 1.35,
    baseEtaDays: 4,
    tagline: 'E-commerce optimized fulfillment & COD network',
  },
  ecom_express: {
    code: 'ecom_express',
    name: 'Ecom Express',
    awbPrefix: 'ECX',
    supportedServices: ['surface', 'express'],
    baseRateInr: 44,
    expressMultiplier: 1.4,
    baseEtaDays: 4,
    tagline: 'Dedicated doorstep & POD verification fleet',
  },
  shadowfax: {
    code: 'shadowfax',
    name: 'Shadowfax',
    awbPrefix: 'SFX',
    supportedServices: ['same_day', 'express'],
    baseRateInr: 55,
    expressMultiplier: 1.3,
    baseEtaDays: 2,
    tagline: 'Hyperlocal & rapid intracity delivery',
  },
};

export const FAILURE_REASON_LABELS: Record<DeliveryFailureReasonCode, string> = {
  CUSTOMER_UNAVAILABLE: 'Customer not available at delivery address',
  CUSTOMER_REFUSED: 'Customer refused to accept delivery',
  ADDRESS_INCOMPLETE: 'Address incomplete or unreachable',
  COD_NOT_READY: 'Cash on Delivery amount not ready',
  PREMISES_CLOSED: 'Delivery premises or gate closed',
  RESCHEDULE_REQUESTED: 'Customer requested delivery reschedule',
};

export const SHIPMENT_TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  label_created: ['pickup_scheduled', 'picked_up', 'cancelled'],
  pickup_scheduled: ['picked_up', 'cancelled'],
  picked_up: ['in_transit', 'out_for_delivery', 'rto_initiated'],
  in_transit: ['in_transit', 'out_for_delivery', 'rto_initiated'],
  out_for_delivery: ['delivered', 'delivery_failed', 'rto_initiated'],
  delivery_failed: ['out_for_delivery', 'delivered', 'rto_initiated'],
  delivered: [],
  rto_initiated: ['rto_delivered'],
  rto_delivered: [],
  cancelled: [],
};

export const TERMINAL_SHIPMENT_STATUSES = new Set<ShipmentStatus>([
  'delivered',
  'rto_delivered',
  'cancelled',
]);

export function isValidCourierCode(code: string): code is CourierCode {
  return Object.prototype.hasOwnProperty.call(SUPPORTED_COURIERS, code);
}

export function isValidServiceType(service: string): service is ServiceType {
  return service === 'surface' || service === 'express' || service === 'same_day';
}

export function isValidShipmentStatus(status: string): status is ShipmentStatus {
  return Object.prototype.hasOwnProperty.call(SHIPMENT_TRANSITIONS, status);
}

export function canTransitionShipment(current: ShipmentStatus, next: ShipmentStatus): boolean {
  const allowed = SHIPMENT_TRANSITIONS[current] || [];
  return allowed.includes(next);
}

export function isShipmentCancellable(status: ShipmentStatus): boolean {
  return status === 'label_created' || status === 'pickup_scheduled';
}

export function validateCourierAndService(courierCode: string, serviceType: string): {
  courier: CourierDefinition;
  service: ServiceType;
} {
  const normalizedCourier = courierCode.trim().toLowerCase();
  if (!isValidCourierCode(normalizedCourier)) {
    throw new ValidationError(
      `Unsupported courier "${courierCode}". Supported couriers: ${Object.keys(SUPPORTED_COURIERS).join(', ')}.`,
    );
  }

  const normalizedService = serviceType.trim().toLowerCase();
  if (!isValidServiceType(normalizedService)) {
    throw new ValidationError(
      `Unsupported service type "${serviceType}". Supported: surface, express, same_day.`,
    );
  }

  const courier = SUPPORTED_COURIERS[normalizedCourier];
  return { courier, service: normalizedService };
}

export interface PackageSpecItemInput {
  orderItemId: string;
  quantity: number;
  remainingQuantity?: number;
  weightKg?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
}

const roundDim = (val: number): number => Math.max(1, Math.round(val * 10) / 10);

/**
 * Computes package weight (grams) and outer box dimensions (cm) from the
 * underlying product catalog attributes of the items included in a shipment.
 */
export function computePackageSpecsFromItems(
  contextItems: PackageSpecItemInput[],
  requestedItems?: Array<{ orderItemId: string; quantity: number }>,
): {
  weightGrams: number;
  dimensionsCm: { length: number; width: number; height: number };
} {
  const qtyByItemId = new Map<string, number>();
  if (requestedItems && requestedItems.length > 0) {
    for (const req of requestedItems) {
      qtyByItemId.set(req.orderItemId, (qtyByItemId.get(req.orderItemId) || 0) + req.quantity);
    }
  }

  let totalWeightGrams = 0;
  let maxLength = 0;
  let maxWidth = 0;
  let totalHeight = 0;
  let hasAnyProductDimension = false;

  for (const item of contextItems) {
    const qty = requestedItems && requestedItems.length > 0
      ? (qtyByItemId.get(item.orderItemId) || 0)
      : (item.remainingQuantity ?? item.quantity);

    if (qty <= 0) continue;

    const unitWeightGrams =
      item.weightKg && Number(item.weightKg) > 0
        ? Math.round(Number(item.weightKg) * 1000)
        : 500;
    totalWeightGrams += unitWeightGrams * qty;

    const len = item.lengthCm && Number(item.lengthCm) > 0 ? Number(item.lengthCm) : 0;
    const wid = item.widthCm && Number(item.widthCm) > 0 ? Number(item.widthCm) : 0;
    const hgt = item.heightCm && Number(item.heightCm) > 0 ? Number(item.heightCm) : 0;

    if (len > 0 || wid > 0 || hgt > 0) {
      hasAnyProductDimension = true;
    }

    maxLength = Math.max(maxLength, len || 20);
    maxWidth = Math.max(maxWidth, wid || 15);
    totalHeight += (hgt || 10) * qty;
  }

  return {
    weightGrams: Math.max(100, totalWeightGrams || 500),
    dimensionsCm: hasAnyProductDimension
      ? {
          length: roundDim(maxLength || 20),
          width: roundDim(maxWidth || 15),
          height: roundDim(totalHeight || 10),
        }
      : { length: 20, width: 15, height: 10 },
  };
}
