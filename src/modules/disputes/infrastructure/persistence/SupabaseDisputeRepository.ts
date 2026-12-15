import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreateDisputeAtomicParams,
  CreateDisputeAtomicResult,
  DisputeRepository,
  ResolveDisputeAtomicParams,
} from '../../application/ports/DisputeRepository.js';
import type {
  DisputeDTO,
  ListDisputesQueryDTO,
  PaginatedDisputesDTO,
} from '../../application/dto/DisputeDTO.js';
import { DisputeMapper } from '../mappers/DisputeMapper.js';
import { mapPostgresRpcError } from '../../../../shared/errors/mapRpcError.js';
import { DomainError } from '../../../../shared/errors/DomainErrors.js';

const DISPUTE_SELECT = `
  *,
  order:orders (id, order_number, customer_name),
  seller_order:seller_orders (id, seller_order_number, shop_name_snapshot),
  return_request:return_requests (id, return_number),
  shop:shops (id, name),
  messages:dispute_messages (*),
  evidence:dispute_evidence (*)
`;

export const createSupabaseDisputeRepository = (
  supabase: SupabaseClient,
): DisputeRepository => ({
  async createDisputeAtomically(
    params: CreateDisputeAtomicParams,
  ): Promise<CreateDisputeAtomicResult> {
    const { data, error } = await supabase.rpc('create_dispute_atomic', {
      p_order_id: params.orderId,
      p_seller_order_id: params.sellerOrderId || null,
      p_return_request_id: params.returnRequestId || null,
      p_refund_id: params.refundId || null,
      p_customer_id: params.customerId,
      p_user_role: params.userRole,
      p_category: params.category,
      p_title: params.title,
      p_description: params.description,
      p_claimed_amount: params.claimedAmount,
      p_priority: params.priority,
      p_evidence: params.evidence,
      p_idempotency_key: params.idempotencyKey || null,
    });

    if (error) {
      mapPostgresRpcError(error, 'Failed to create dispute');
    }

    return data as CreateDisputeAtomicResult;
  },

  async addMessage(params): Promise<void> {
    const { data: msgRow, error: msgError } = await supabase
      .from('dispute_messages')
      .insert({
        dispute_id: params.disputeId,
        sender_id: params.senderId,
        sender_role: params.senderRole,
        message: params.message,
        is_internal_admin_note: params.isInternalAdminNote,
      })
      .select('id')
      .single();

    if (msgError) {
      throw new DomainError(`Failed to post dispute message: ${msgError.message}`);
    }

    if (params.evidence.length > 0) {
      const rows = params.evidence.map((ev) => ({
        dispute_id: params.disputeId,
        message_id: msgRow.id,
        uploaded_by: params.senderId,
        uploader_role: params.senderRole,
        image_url: ev.imageUrl,
        public_id: ev.publicId || null,
        caption: ev.caption || null,
      }));
      const { error: evError } = await supabase.from('dispute_evidence').insert(rows);
      if (evError) {
        throw new DomainError(`Failed to attach dispute evidence: ${evError.message}`);
      }
    }
  },

  async updateDisputeStatus(disputeId: string, status: string): Promise<void> {
    const { error } = await supabase
      .from('disputes')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', disputeId);

    if (error) {
      throw new DomainError(`Failed to update dispute status: ${error.message}`);
    }
  },

  async resolveDisputeAtomically(
    params: ResolveDisputeAtomicParams,
  ): Promise<Record<string, unknown>> {
    const { data, error } = await supabase.rpc('resolve_dispute_atomic', {
      p_dispute_id: params.disputeId,
      p_admin_id: params.adminId,
      p_outcome: params.outcome,
      p_resolution_notes: params.resolutionNotes,
      p_resolved_amount: params.resolvedAmount !== undefined ? params.resolvedAmount : null,
      p_override_return_decision: params.overrideReturnDecision,
      p_refund_id: params.refundId || null,
    });

    if (error) {
      mapPostgresRpcError(error, 'Failed to resolve dispute');
    }

    return (data || {}) as Record<string, unknown>;
  },

  async findById(disputeId: string, includeInternalNotes = false): Promise<DisputeDTO | null> {
    const { data, error } = await supabase
      .from('disputes')
      .select(DISPUTE_SELECT)
      .eq('id', disputeId)
      .maybeSingle();

    if (error) {
      throw new DomainError(`Failed to fetch dispute: ${error.message}`);
    }

    return data ? DisputeMapper.toDTO(data, includeInternalNotes) : null;
  },

  async listDisputes(query: ListDisputesQueryDTO): Promise<PaginatedDisputesDTO> {
    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(50, Math.max(1, Number(query.limit || 15)));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let req = supabase.from('disputes').select(DISPUTE_SELECT, { count: 'exact' });
    if (query.customerId) req = req.eq('customer_id', query.customerId);
    if (query.sellerId) req = req.eq('seller_id', query.sellerId);
    if (query.status && query.status !== 'all') {
      const statuses = query.status.split(',').map((s) => s.trim()).filter(Boolean);
      if (statuses.length > 0) req = req.in('status', statuses);
    }
    if (query.priority && query.priority !== 'all') {
      req = req.eq('priority', query.priority);
    }
    if (query.search && query.search.trim() !== '') {
      const s = query.search.trim();
      req = req.or(`dispute_number.ilike.%${s}%,title.ilike.%${s}%,description.ilike.%${s}%`);
    }

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      throw new DomainError(`Failed to list disputes: ${error.message}`);
    }

    const total = count ?? 0;
    return {
      disputes: (data || []).map((row) =>
        DisputeMapper.toDTO(row, Boolean(query.includeInternalNotes)),
      ),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },
});
