import type {
  DisputeCategory,
  DisputeOutcome,
  DisputePriority,
  DisputeStatus,
} from '../../domain/entities/Dispute.js';

export interface DisputeEvidenceInputDTO {
  imageDataUri?: string;
  imageUrl?: string;
  fileName?: string;
  mimeType?: string;
  caption?: string;
}

export interface CreateDisputeInputDTO {
  orderId: string;
  sellerOrderId?: string;
  returnRequestId?: string;
  refundId?: string;
  customerId: string;
  userRole: string;
  category: DisputeCategory;
  title: string;
  description: string;
  claimedAmount?: number;
  priority?: DisputePriority;
  evidence?: DisputeEvidenceInputDTO[];
  idempotencyKey?: string;
}

export interface AddDisputeMessageInputDTO {
  disputeId: string;
  senderId: string;
  senderRole: string;
  message: string;
  isInternalAdminNote?: boolean;
  evidence?: DisputeEvidenceInputDTO[];
}

export interface ResolveDisputeInputDTO {
  disputeId: string;
  adminId: string;
  adminRole: string;
  outcome: DisputeOutcome;
  resolutionNotes: string;
  resolvedAmount?: number;
  overrideReturnDecision?: boolean;
  issueRefund?: boolean;
  restock?: boolean;
  idempotencyKey?: string;
}

export interface DisputeMessageDTO {
  id: string;
  senderId: string | null;
  senderRole: string;
  message: string;
  isInternalAdminNote: boolean;
  createdAt: string;
}

export interface DisputeEvidenceDTO {
  id: string;
  messageId: string | null;
  uploadedBy: string | null;
  uploaderRole: string;
  imageUrl: string;
  publicId?: string | null;
  caption?: string | null;
  createdAt: string;
}

export interface DisputeDTO {
  id: string;
  disputeNumber: string;
  orderId: string;
  orderNumber?: string;
  sellerOrderId?: string | null;
  sellerOrderNumber?: string | null;
  returnRequestId?: string | null;
  returnNumber?: string | null;
  refundId?: string | null;
  customerId: string;
  customerName?: string;
  shopId?: string | null;
  shopName?: string | null;
  sellerId?: string | null;
  category: DisputeCategory;
  title: string;
  description: string;
  claimedAmount: number;
  currency: string;
  status: DisputeStatus;
  priority: DisputePriority;
  resolutionNotes?: string | null;
  resolvedAmount?: number | null;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  overrideReturnDecision: boolean;
  messages: DisputeMessageDTO[];
  evidence: DisputeEvidenceDTO[];
  createdAt: string;
  updatedAt: string;
  isIdempotentReplay?: boolean;
}

export interface ListDisputesQueryDTO {
  customerId?: string;
  sellerId?: string;
  status?: string;
  priority?: string;
  search?: string;
  page?: number;
  limit?: number;
  includeInternalNotes?: boolean;
}

export interface PaginatedDisputesDTO {
  disputes: DisputeDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
