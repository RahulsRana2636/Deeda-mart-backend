import type {
  PaginatedShipmentsDTO,
  ShipmentDTO,
  ShipmentDimensionsDTO,
  CreateShipmentItemInput,
} from '../dto/ShipmentDTO.js';

export interface SellerOrderShipmentContext {
  sellerOrderId: string;
  sellerOrderNumber: string;
  orderId: string;
  orderNumber: string;
  shopId: string;
  sellerId: string;
  shopName: string;
  shopLocation: string | null;
  status: string;
  paymentMethod: string | null;
  paymentStatus: string;
  totalAmount: number;
  customerName: string;
  customerPhone: string | null;
  shippingAddressSnapshot: {
    id: string;
    recipientName: string;
    phone: string;
    houseBuilding: string;
    street: string | null;
    landmark: string | null;
    locality: string | null;
    village: string | null;
    city: string;
    district: string | null;
    state: string;
    postalCode: string;
    country: string;
  };
  items: Array<{
    orderItemId: string;
    productId: string | null;
    productName: string;
    quantity: number;
    shippedQuantity: number;
    remainingQuantity: number;
    weightKg?: number | null;
    lengthCm?: number | null;
    widthCm?: number | null;
    heightCm?: number | null;
  }>;
}

export interface CreateShipmentAtomicParams {
  sellerOrderId: string;
  userId: string;
  userRole: string;
  provider: string;
  courierCode: string;
  courierName: string;
  serviceType: string;
  trackingNumber: string;
  trackingUrl: string;
  estimatedDeliveryAt: string;
  shippingCost: number;
  weightGrams: number;
  dimensionsCm: ShipmentDimensionsDTO;
  maxDeliveryAttempts: number;
  providerShipmentId?: string | null;
  providerOrderId?: string | null;
  notes?: string;
  items?: CreateShipmentItemInput[];
  metadata?: Record<string, unknown>;
}

export interface TransitionShipmentStatusParams {
  shipmentId: string;
  newStatus: string;
  actorId: string | null;
  actorType: 'seller' | 'admin' | 'courier' | 'webhook' | 'system';
  eventCode: string;
  description: string;
  location?: string | null;
  pickupScheduledAt?: string | null;
  pickupSlot?: string | null;
  pickupToken?: string | null;
  failureReason?: string | null;
  nextRetryAt?: string | null;
  podImageUrl?: string | null;
  podPublicId?: string | null;
  podReceiverName?: string | null;
  podNotes?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ReassignCourierParams {
  shipmentId: string;
  provider: string;
  courierCode: string;
  courierName: string;
  serviceType: string;
  trackingNumber: string;
  trackingUrl: string;
  estimatedDeliveryAt: string;
  shippingCost: number;
  actorId: string;
  actorType: 'seller' | 'admin';
  description: string;
}

export interface FindSellerShipmentsParams {
  sellerId?: string;
  isAdmin?: boolean;
  page: number;
  limit: number;
  status?: string;
  courierCode?: string;
  search?: string;
}

export interface RecordWebhookEventParams {
  provider: string;
  providerEventId: string;
  eventType: string;
  shipmentId?: string | null;
  trackingNumber?: string | null;
  signatureVerified: boolean;
  processingStatus: 'received' | 'processing' | 'processed' | 'failed' | 'ignored';
  payload: Record<string, unknown>;
  errorMessage?: string | null;
}

export interface ShipmentRepository {
  getSellerOrderContext(sellerOrderId: string): Promise<SellerOrderShipmentContext | null>;
  createShipmentAtomically(params: CreateShipmentAtomicParams): Promise<ShipmentDTO>;
  transitionStatusAtomically(params: TransitionShipmentStatusParams): Promise<ShipmentDTO>;
  reassignCourier(params: ReassignCourierParams): Promise<ShipmentDTO>;
  findById(shipmentId: string): Promise<ShipmentDTO | null>;
  findByTrackingNumber(trackingNumber: string): Promise<ShipmentDTO | null>;
  findByOrderId(orderId: string): Promise<ShipmentDTO[]>;
  findBySellerOrderId(sellerOrderId: string): Promise<ShipmentDTO[]>;
  findPaginatedShipments(params: FindSellerShipmentsParams): Promise<PaginatedShipmentsDTO>;
  findOrderOwnerId(orderId: string): Promise<string | null>;
  findWebhookEvent(provider: string, providerEventId: string): Promise<{ id: string; processingStatus: string } | null>;
  saveWebhookEvent(params: RecordWebhookEventParams): Promise<void>;
}
