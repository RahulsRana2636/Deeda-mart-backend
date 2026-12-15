import type {
  ReturnInspectionCondition,
  ReturnReasonCode,
  ReturnResolutionType,
  ReturnStatus,
} from '../../domain/entities/ReturnRequest.js';

export interface ReturnEvidenceInputDTO {
  imageDataUri?: string;
  imageUrl?: string;
  fileName?: string;
  mimeType?: string;
  caption?: string;
}

export interface CreateReturnRequestInputDTO {
  orderId: string;
  sellerOrderId: string;
  customerId: string;
  userRole: string;
  resolutionType: ReturnResolutionType;
  reasonCode: ReturnReasonCode;
  reasonDetails?: string;
  items: Array<{
    orderItemId: string;
    quantity: number;
    replacementProductId?: string;
    replacementVariant?: Record<string, unknown>;
  }>;
  evidence?: ReturnEvidenceInputDTO[];
  payoutDestination?: {
    upiId?: string;
    accountHolderName?: string;
    accountNumberLast4?: string;
    ifsc?: string;
  };
  idempotencyKey?: string;
}

export interface ReviewReturnRequestInputDTO {
  returnId: string;
  actorId: string;
  actorRole: string;
  decision: 'approved' | 'rejected' | 'under_review' | 'overridden_approved';
  rejectionReason?: string;
  sellerNotes?: string;
  overrideReason?: string;
  approvedRefundAmount?: number;
}

export interface ProcessReturnStepInputDTO {
  returnId: string;
  actorId: string;
  actorRole: string;
  action:
    | 'cancel_by_customer'
    | 'schedule_pickup'
    | 'mark_in_transit'
    | 'mark_received'
    | 'inspect'
    | 'dispatch_replacement'
    | 'complete_replacement'
    | 'complete_refund';
  reverseCourierName?: string;
  reverseTrackingNumber?: string;
  inspectionCondition?: ReturnInspectionCondition;
  inspectionNotes?: string;
  replacementNotes?: string;
  courierCode?: 'delhivery' | 'bluedart' | 'dtdc' | 'xpressbees' | 'ecom_express' | 'shadowfax';
  serviceType?: 'surface' | 'express' | 'same_day';
  triggerRefundOnInspect?: boolean;
  restockOverride?: boolean;
  refundAmount?: number;
  notes?: string;
  idempotencyKey?: string;
}

export interface ReturnItemDTO {
  id: string;
  orderItemId: string;
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  refundableLineAmount: number;
  replacementProductId?: string | null;
  replacementVariant?: Record<string, unknown>;
  restockedQuantity: number;
}

export interface ReturnEvidenceDTO {
  id: string;
  uploadedBy: string | null;
  uploaderRole: string;
  imageUrl: string;
  publicId?: string | null;
  caption?: string | null;
  createdAt: string;
}

export interface ReturnEventDTO {
  id: string;
  previousStatus: string | null;
  newStatus: string;
  actorId: string | null;
  actorRole: string;
  notes: string | null;
  createdAt: string;
}

export interface ReturnRequestDTO {
  id: string;
  returnNumber: string;
  orderId: string;
  orderNumber?: string;
  sellerOrderId: string;
  sellerOrderNumber?: string;
  shopId: string;
  shopName?: string;
  sellerId: string;
  customerId: string;
  customerName?: string;
  resolutionType: ReturnResolutionType;
  reasonCode: ReturnReasonCode;
  reasonDetails?: string | null;
  status: ReturnStatus;
  rejectionReason?: string | null;
  sellerNotes?: string | null;
  adminOverrideReason?: string | null;
  overriddenBy?: string | null;
  overriddenAt?: string | null;
  inspectionCondition?: ReturnInspectionCondition | null;
  inspectionNotes?: string | null;
  inspectedAt?: string | null;
  restockEligible: boolean;
  restockApplied: boolean;
  reverseCourierName?: string | null;
  reverseTrackingNumber?: string | null;
  pickupScheduledAt?: string | null;
  receivedAt?: string | null;
  replacementShipmentId?: string | null;
  replacementNotes?: string | null;
  requestedRefundAmount: number;
  approvedRefundAmount?: number | null;
  currency: string;
  payoutDestination?: Record<string, unknown>;
  items: ReturnItemDTO[];
  evidence: ReturnEvidenceDTO[];
  events: ReturnEventDTO[];
  createdAt: string;
  updatedAt: string;
  isIdempotentReplay?: boolean;
}

export interface ListReturnsQueryDTO {
  userId?: string;
  sellerId?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedReturnsDTO {
  returns: ReturnRequestDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
