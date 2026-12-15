import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreateReturnAtomicParams,
  CreateReturnAtomicResult,
  ProcessReturnStepAtomicParams,
  ReturnRepository,
  ReviewReturnAtomicParams,
} from '../../application/ports/ReturnRepository.js';
import type {
  ListReturnsQueryDTO,
  PaginatedReturnsDTO,
  ReturnRequestDTO,
} from '../../application/dto/ReturnDTO.js';
import { ReturnMapper } from '../mappers/ReturnMapper.js';
import { mapPostgresRpcError } from '../../../../shared/errors/mapRpcError.js';
import { DomainError } from '../../../../shared/errors/DomainErrors.js';

const RETURN_SELECT = `
  *,
  order:orders (id, order_number, customer_name),
  seller_order:seller_orders (id, seller_order_number, shop_name_snapshot),
  shop:shops (id, name),
  items:return_items (*),
  evidence:return_evidence (*),
  events:return_events (*)
`;

export const createSupabaseReturnRepository = (
  supabase: SupabaseClient,
): ReturnRepository => {
  return {
    async createReturnRequestAtomically(
      params: CreateReturnAtomicParams,
    ): Promise<CreateReturnAtomicResult> {
      const { data, error } = await supabase.rpc('create_return_request_atomic', {
        p_order_id: params.orderId,
        p_seller_order_id: params.sellerOrderId,
        p_customer_id: params.customerId,
        p_user_role: params.userRole,
        p_resolution_type: params.resolutionType,
        p_reason_code: params.reasonCode,
        p_reason_details: params.reasonDetails || null,
        p_items: params.items,
        p_evidence: params.evidence,
        p_payout_destination: params.payoutDestination || {},
        p_idempotency_key: params.idempotencyKey || null,
        p_default_window_days: params.defaultWindowDays,
      });

      if (error) {
        mapPostgresRpcError(error, 'Failed to create return request');
      }

      return data as CreateReturnAtomicResult;
    },

    async reviewReturnRequestAtomically(
      params: ReviewReturnAtomicParams,
    ): Promise<Record<string, unknown>> {
      const { data, error } = await supabase.rpc('review_return_request_atomic', {
        p_return_id: params.returnId,
        p_actor_id: params.actorId,
        p_actor_role: params.actorRole,
        p_decision: params.decision,
        p_rejection_reason: params.rejectionReason || null,
        p_seller_notes: params.sellerNotes || null,
        p_override_reason: params.overrideReason || null,
        p_approved_refund_amount:
          params.approvedRefundAmount !== undefined ? params.approvedRefundAmount : null,
      });

      if (error) {
        mapPostgresRpcError(error, 'Failed to review return request');
      }

      return (data || {}) as Record<string, unknown>;
    },

    async processReturnStepAtomically(
      params: ProcessReturnStepAtomicParams,
    ): Promise<Record<string, unknown>> {
      const { data, error } = await supabase.rpc('process_return_step_atomic', {
        p_return_id: params.returnId,
        p_actor_id: params.actorId,
        p_actor_role: params.actorRole,
        p_action: params.action,
        p_reverse_courier_name: params.reverseCourierName || null,
        p_reverse_tracking_number: params.reverseTrackingNumber || null,
        p_inspection_condition: params.inspectionCondition || null,
        p_inspection_notes: params.inspectionNotes || null,
        p_replacement_shipment_id: params.replacementShipmentId || null,
        p_replacement_notes: params.replacementNotes || null,
        p_notes: params.notes || null,
      });

      if (error) {
        mapPostgresRpcError(error, 'Failed to process return step');
      }

      return (data || {}) as Record<string, unknown>;
    },

    async findById(returnId: string): Promise<ReturnRequestDTO | null> {
      const { data, error } = await supabase
        .from('return_requests')
        .select(RETURN_SELECT)
        .eq('id', returnId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to load return request: ${error.message}`);
      }

      return data ? ReturnMapper.toDTO(data) : null;
    },

    async listReturns(query: ListReturnsQueryDTO): Promise<PaginatedReturnsDTO> {
      const page = Math.max(1, Number(query.page || 1));
      const limit = Math.min(50, Math.max(1, Number(query.limit || 15)));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let req = supabase
        .from('return_requests')
        .select(RETURN_SELECT, { count: 'exact' });

      if (query.userId) {
        req = req.eq('customer_id', query.userId);
      }
      if (query.sellerId) {
        req = req.eq('seller_id', query.sellerId);
      }
      if (query.status && query.status !== 'all') {
        const statuses = query.status.split(',').map((s) => s.trim()).filter(Boolean);
        if (statuses.length > 0) {
          req = req.in('status', statuses);
        }
      }
      if (query.search && query.search.trim() !== '') {
        const s = query.search.trim();
        req = req.or(`return_number.ilike.%${s}%,reason_details.ilike.%${s}%`);
      }

      const { data, count, error } = await req
        .order('created_at', { ascending: false })
        .range(from, to);

      if (error) {
        throw new DomainError(`Failed to list return requests: ${error.message}`);
      }

      const total = count ?? 0;
      return {
        returns: (data || []).map((row) => ReturnMapper.toDTO(row)),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    },
  };
};
