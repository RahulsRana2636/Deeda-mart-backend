import type {
  ListReturnsQueryDTO,
  PaginatedReturnsDTO,
  ReturnRequestDTO,
} from '../dto/ReturnDTO.js';

export interface CreateReturnAtomicParams {
  orderId: string;
  sellerOrderId: string;
  customerId: string;
  userRole: string;
  resolutionType: string;
  reasonCode: string;
  reasonDetails?: string;
  items: Array<{
    orderItemId: string;
    quantity: number;
    replacementProductId?: string;
    replacementVariant?: Record<string, unknown>;
  }>;
  evidence: Array<{
    imageUrl: string;
    publicId?: string | null;
    caption?: string | null;
  }>;
  payoutDestination?: Record<string, unknown>;
  idempotencyKey?: string;
  defaultWindowDays: number;
}

export interface CreateReturnAtomicResult {
  success: boolean;
  isIdempotentReplay: boolean;
  returnId: string;
  returnNumber: string;
  orderId: string;
  orderNumber?: string;
  sellerOrderId: string;
  shopName?: string;
  customerId: string;
  sellerId: string;
  status: string;
  requestedRefundAmount: number;
}

export interface ReviewReturnAtomicParams {
  returnId: string;
  actorId: string;
  actorRole: string;
  decision: string;
  rejectionReason?: string;
  sellerNotes?: string;
  overrideReason?: string;
  approvedRefundAmount?: number;
}

export interface ProcessReturnStepAtomicParams {
  returnId: string;
  actorId: string;
  actorRole: string;
  action: string;
  reverseCourierName?: string;
  reverseTrackingNumber?: string;
  inspectionCondition?: string;
  inspectionNotes?: string;
  replacementShipmentId?: string;
  replacementNotes?: string;
  notes?: string;
}

export interface ReturnRepository {
  createReturnRequestAtomically(params: CreateReturnAtomicParams): Promise<CreateReturnAtomicResult>;
  reviewReturnRequestAtomically(params: ReviewReturnAtomicParams): Promise<Record<string, unknown>>;
  processReturnStepAtomically(params: ProcessReturnStepAtomicParams): Promise<Record<string, unknown>>;
  findById(returnId: string): Promise<ReturnRequestDTO | null>;
  listReturns(query: ListReturnsQueryDTO): Promise<PaginatedReturnsDTO>;
}
