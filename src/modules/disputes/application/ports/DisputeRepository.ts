import type {
  DisputeDTO,
  ListDisputesQueryDTO,
  PaginatedDisputesDTO,
} from '../dto/DisputeDTO.js';

export interface CreateDisputeAtomicParams {
  orderId: string;
  sellerOrderId?: string;
  returnRequestId?: string;
  refundId?: string;
  customerId: string;
  userRole: string;
  category: string;
  title: string;
  description: string;
  claimedAmount: number;
  priority: string;
  evidence: Array<{
    imageUrl: string;
    publicId?: string | null;
    caption?: string | null;
  }>;
  idempotencyKey?: string;
}

export interface CreateDisputeAtomicResult {
  success: boolean;
  isIdempotentReplay: boolean;
  disputeId: string;
  disputeNumber: string;
  orderId: string;
  orderNumber?: string;
  customerId: string;
  sellerId?: string | null;
  status: string;
  claimedAmount: number;
  currency: string;
}

export interface ResolveDisputeAtomicParams {
  disputeId: string;
  adminId: string;
  outcome: string;
  resolutionNotes: string;
  resolvedAmount?: number;
  overrideReturnDecision: boolean;
  refundId?: string;
}

export interface DisputeRepository {
  createDisputeAtomically(params: CreateDisputeAtomicParams): Promise<CreateDisputeAtomicResult>;
  addMessage(params: {
    disputeId: string;
    senderId: string;
    senderRole: string;
    message: string;
    isInternalAdminNote: boolean;
    evidence: Array<{ imageUrl: string; publicId?: string | null; caption?: string | null }>;
  }): Promise<void>;
  updateDisputeStatus(disputeId: string, status: string): Promise<void>;
  resolveDisputeAtomically(params: ResolveDisputeAtomicParams): Promise<Record<string, unknown>>;
  findById(disputeId: string, includeInternalNotes?: boolean): Promise<DisputeDTO | null>;
  listDisputes(query: ListDisputesQueryDTO): Promise<PaginatedDisputesDTO>;
}
