import type {
  CourierCode,
  DeliveryFailureReasonCode,
  ServiceType,
  ShipmentStatus,
  ShippingProviderCode,
} from '../../domain/entities/Shipment.js';
import type { OrderAddressSnapshot } from '../../../orders/domain/entities/Order.js';

export interface ShipmentDimensionsDTO {
  length: number;
  width: number;
  height: number;
}

export interface ShipmentItemDTO {
  id: string;
  orderItemId: string;
  productId: string | null;
  productName: string;
  quantity: number;
}

export interface ShipmentEventDTO {
  id: string;
  shipmentId: string;
  previousStatus: ShipmentStatus | null;
  newStatus: ShipmentStatus;
  eventCode: string;
  location: string | null;
  description: string;
  actorId: string | null;
  actorType: 'seller' | 'admin' | 'courier' | 'webhook' | 'system';
  occurredAt: string;
  createdAt: string;
}

export interface ShipmentDTO {
  id: string;
  shipmentNumber: string;
  orderId: string;
  orderNumber?: string;
  sellerOrderId: string;
  sellerOrderNumber?: string;
  shopId: string;
  sellerId?: string;
  shopName?: string;
  shopLocation?: string | null;
  provider: ShippingProviderCode | string;
  providerShipmentId?: string | null;
  providerOrderId?: string | null;
  courierCode: CourierCode | string;
  courierName: string;
  serviceType: ServiceType | string;
  trackingNumber: string;
  trackingUrl: string;
  labelUrl?: string | null;
  status: ShipmentStatus;
  shippingCost: number;
  weightGrams: number;
  dimensionsCm: ShipmentDimensionsDTO;
  isCod: boolean;
  codAmount: number;
  pickupScheduledAt?: string | null;
  pickupSlot?: string | null;
  pickupToken?: string | null;
  pickedUpAt?: string | null;
  estimatedDeliveryAt: string;
  deliveredAt?: string | null;
  deliveryAttempts: number;
  maxDeliveryAttempts: number;
  lastFailureReason?: string | null;
  nextRetryAt?: string | null;
  podImageUrl?: string | null;
  podPublicId?: string | null;
  podReceiverName?: string | null;
  podNotes?: string | null;
  podCapturedAt?: string | null;
  currentLocation?: string | null;
  notes?: string | null;
  customerName?: string;
  shippingAddressSnapshot?: OrderAddressSnapshot;
  items: ShipmentItemDTO[];
  events: ShipmentEventDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface PublicTrackingDTO {
  trackingNumber: string;
  trackingUrl: string;
  shipmentNumber: string;
  orderNumber?: string;
  sellerOrderNumber?: string;
  shopName?: string;
  courierCode: string;
  courierName: string;
  serviceType: string;
  status: ShipmentStatus;
  estimatedDeliveryAt: string;
  deliveredAt?: string | null;
  pickupScheduledAt?: string | null;
  pickedUpAt?: string | null;
  deliveryAttempts: number;
  maxDeliveryAttempts: number;
  lastFailureReason?: string | null;
  nextRetryAt?: string | null;
  currentLocation?: string | null;
  destinationSummary: {
    city: string;
    state: string;
    postalCode: string;
    recipientName?: string;
  } | null;
  isAuthenticatedDetail: boolean;
  podImageUrl?: string | null;
  podReceiverName?: string | null;
  podCapturedAt?: string | null;
  items?: ShipmentItemDTO[];
  events: ShipmentEventDTO[];
}

export interface CreateShipmentItemInput {
  orderItemId: string;
  quantity: number;
}

export interface CreateShipmentInputDTO {
  sellerOrderId: string;
  courierCode?: CourierCode | string;
  serviceType?: ServiceType | string;
  weightGrams?: number;
  dimensionsCm?: Partial<ShipmentDimensionsDTO>;
  notes?: string;
  items?: CreateShipmentItemInput[];
  autoSchedulePickup?: boolean;
  pickupSlot?: string;
  userId: string;
  userRole: string;
}

export interface AssignCourierInputDTO {
  shipmentId: string;
  courierCode: CourierCode | string;
  serviceType?: ServiceType | string;
  userId: string;
  userRole: string;
}

export interface SchedulePickupInputDTO {
  shipmentId: string;
  pickupDate?: string;
  pickupSlot?: string;
  userId: string;
  userRole: string;
}

export interface UpdateShipmentStatusInputDTO {
  shipmentId: string;
  newStatus: 'picked_up' | 'in_transit' | 'out_for_delivery' | 'rto_initiated' | 'rto_delivered';
  location?: string;
  description?: string;
  userId: string;
  userRole: string;
}

export interface RecordFailedDeliveryInputDTO {
  shipmentId: string;
  reasonCode: DeliveryFailureReasonCode | string;
  reasonDetails?: string;
  location?: string;
  nextRetryAt?: string;
  userId: string;
  userRole: string;
}

export interface ConfirmDeliveryInputDTO {
  shipmentId: string;
  receiverName: string;
  notes?: string;
  location?: string;
  podImageDataUri?: string;
  podFileBuffer?: Buffer;
  podMimeType?: string;
  podFileName?: string;
  userId: string;
  userRole: string;
}

export interface CancelShipmentInputDTO {
  shipmentId: string;
  reason?: string;
  userId: string;
  userRole: string;
}

export interface PaginatedShipmentsDTO {
  shipments: ShipmentDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface CourierRateQuoteDTO {
  provider: string;
  courierCode: CourierCode;
  courierName: string;
  serviceType: ServiceType;
  estimatedChargeInr: number;
  estimatedDays: number;
  estimatedDeliveryAt: string;
  tagline: string;
}
