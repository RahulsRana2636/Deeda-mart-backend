import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaginatedResult } from '../../../../shared/types/common.types.js';
import type {
  CommunicationDelivery,
  SupportAttachment,
  SupportMessage,
  SupportStatusHistoryEntry,
  SupportTicket,
} from '../../domain/entities/SupportTicket.js';
import type {
  AdminSupportDashboardMetrics,
  AdminTicketFilters,
  CustomerTicketFilters,
} from '../../application/dto/SupportDTO.js';
import type {
  CreateAttachmentRecord,
  CreateCommunicationDeliveryRecord,
  CreateHistoryRecord,
  CreateMessageRecord,
  CreateTicketRecord,
  SupportTicketRepository,
} from '../../application/ports/SupportTicketRepository.js';

const mapTicketRow = (row: any): SupportTicket => ({
  id: row.id,
  ticketNumber: row.ticket_number,
  userId: row.user_id ?? null,
  contactName: row.contact_name,
  contactEmail: row.contact_email,
  contactPhone: row.contact_phone ?? null,
  guestAccessTokenHash: row.guest_access_token_hash ?? null,
  category: row.category,
  priority: row.priority,
  status: row.status,
  sourceChannel: row.source_channel,
  subject: row.subject,
  description: row.description,
  orderId: row.order_id ?? null,
  paymentId: row.payment_id ?? null,
  returnId: row.return_id ?? null,
  disputeId: row.dispute_id ?? null,
  assignedAdminId: row.assigned_admin_id ?? null,
  assignedAt: row.assigned_at ?? null,
  escalatedAt: row.escalated_at ?? null,
  escalatedBy: row.escalated_by ?? null,
  escalationReason: row.escalation_reason ?? null,
  firstResponseAt: row.first_response_at ?? null,
  slaDueAt: row.sla_due_at ?? null,
  resolvedAt: row.resolved_at ?? null,
  closedAt: row.closed_at ?? null,
  resolutionSummary: row.resolution_summary ?? null,
  resolutionTimeMinutes: row.resolution_time_minutes ?? null,
  metadata: row.metadata ?? {},
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  orderNumber: row.order?.order_number ?? null,
  customerName: row.contact_name ?? row.customer?.email ?? null,
  assignedAdminName: row.assigned_admin?.email ?? null,
});

const mapMessageRow = (row: any): SupportMessage => ({
  id: row.id,
  ticketId: row.ticket_id,
  senderId: row.sender_id ?? null,
  senderRole: row.sender_role,
  senderName: row.sender?.email ?? null,
  messageType: row.message_type,
  channel: row.channel,
  body: row.body,
  isInternal: Boolean(row.is_internal),
  externalMessageId: row.external_message_id ?? null,
  metadata: row.metadata ?? {},
  createdAt: row.created_at,
});

const mapAttachmentRow = (row: any): SupportAttachment => ({
  id: row.id,
  ticketId: row.ticket_id,
  messageId: row.message_id ?? null,
  mediaAssetId: row.media_asset_id ?? null,
  fileUrl: row.file_url,
  fileName: row.file_name,
  mimeType: row.mime_type ?? null,
  fileSizeBytes: row.file_size_bytes ?? null,
  uploadedBy: row.uploaded_by ?? null,
  createdAt: row.created_at,
});

const mapHistoryRow = (row: any): SupportStatusHistoryEntry => ({
  id: row.id,
  ticketId: row.ticket_id,
  actorId: row.actor_id ?? null,
  actorRole: row.actor_role,
  actorName: row.actor?.email ?? null,
  action: row.action,
  fromValue: row.from_value ?? null,
  toValue: row.to_value ?? null,
  note: row.note ?? null,
  createdAt: row.created_at,
});

const mapDeliveryRow = (row: any): CommunicationDelivery => ({
  id: row.id,
  ticketId: row.ticket_id ?? null,
  userId: row.user_id ?? null,
  channel: row.channel,
  recipient: row.recipient,
  templateKey: row.template_key ?? null,
  status: row.status,
  providerMessageId: row.provider_message_id ?? null,
  errorMessage: row.error_message ?? null,
  metadata: row.metadata ?? {},
  createdAt: row.created_at,
});

const TICKET_SELECT = `
  *,
  order:orders!support_tickets_order_id_fkey (order_number),
  customer:users!support_tickets_user_id_fkey (email),
  assigned_admin:users!support_tickets_assigned_admin_id_fkey (email)
`;

export const createSupabaseSupportRepository = (
  supabase: SupabaseClient,
): SupportTicketRepository => ({
  async createTicket(record: CreateTicketRecord): Promise<SupportTicket> {
    const { data, error } = await supabase
      .from('support_tickets')
      .insert({
        ticket_number: record.ticketNumber,
        user_id: record.userId,
        contact_name: record.contactName,
        contact_email: record.contactEmail,
        contact_phone: record.contactPhone,
        guest_access_token_hash: record.guestAccessTokenHash,
        category: record.category,
        priority: record.priority,
        status: record.status,
        source_channel: record.sourceChannel,
        subject: record.subject,
        description: record.description,
        order_id: record.orderId,
        payment_id: record.paymentId,
        return_id: record.returnId,
        dispute_id: record.disputeId,
        sla_due_at: record.slaDueAt,
        metadata: record.metadata ?? {},
      })
      .select(TICKET_SELECT)
      .single();

    if (error) throw new Error(`Failed to create support ticket: ${error.message}`);
    return mapTicketRow(data);
  },

  async findById(ticketId: string): Promise<SupportTicket | null> {
    const { data, error } = await supabase
      .from('support_tickets')
      .select(TICKET_SELECT)
      .eq('id', ticketId)
      .maybeSingle();

    if (error) throw new Error(`Failed to find support ticket: ${error.message}`);
    return data ? mapTicketRow(data) : null;
  },

  async findByTicketNumber(ticketNumber: string): Promise<SupportTicket | null> {
    const { data, error } = await supabase
      .from('support_tickets')
      .select(TICKET_SELECT)
      .eq('ticket_number', ticketNumber)
      .maybeSingle();

    if (error) throw new Error(`Failed to find support ticket by number: ${error.message}`);
    return data ? mapTicketRow(data) : null;
  },

  async listByUser(
    userId: string,
    filters: CustomerTicketFilters,
  ): Promise<PaginatedResult<SupportTicket>> {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(50, Math.max(1, filters.limit ?? 20));
    const offset = (page - 1) * limit;

    let query = supabase
      .from('support_tickets')
      .select(TICKET_SELECT, { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (filters.status) query = query.eq('status', filters.status);
    if (filters.category) query = query.eq('category', filters.category);

    const { data, error, count } = await query;
    if (error) throw new Error(`Failed to list customer support tickets: ${error.message}`);

    const total = count ?? 0;
    return {
      data: (data ?? []).map(mapTicketRow),
      pagination: {
        total,
        currentPage: page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  },

  async listForAdmin(filters: AdminTicketFilters): Promise<PaginatedResult<SupportTicket>> {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const offset = (page - 1) * limit;

    let query = supabase
      .from('support_tickets')
      .select(TICKET_SELECT, { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (filters.status) query = query.eq('status', filters.status);
    if (filters.priority) query = query.eq('priority', filters.priority);
    if (filters.category) query = query.eq('category', filters.category);
    if (filters.assignedAdminId) query = query.eq('assigned_admin_id', filters.assignedAdminId);
    if (filters.unassignedOnly) query = query.is('assigned_admin_id', null);
    if (filters.escalatedOnly) query = query.eq('status', 'escalated');
    if (filters.search && filters.search.trim()) {
      const term = filters.search.trim();
      query = query.or(
        `ticket_number.ilike.%${term}%,subject.ilike.%${term}%,contact_email.ilike.%${term}%,contact_name.ilike.%${term}%`,
      );
    }

    const { data, error, count } = await query;
    if (error) throw new Error(`Failed to list admin support tickets: ${error.message}`);

    const total = count ?? 0;
    return {
      data: (data ?? []).map(mapTicketRow),
      pagination: {
        total,
        currentPage: page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  },

  async updateTicket(ticketId, patch): Promise<SupportTicket> {
    const updatePayload: Record<string, unknown> = {};
    if (patch.status !== undefined) updatePayload.status = patch.status;
    if (patch.priority !== undefined) updatePayload.priority = patch.priority;
    if (patch.assignedAdminId !== undefined) updatePayload.assigned_admin_id = patch.assignedAdminId;
    if (patch.assignedAt !== undefined) updatePayload.assigned_at = patch.assignedAt;
    if (patch.escalatedAt !== undefined) updatePayload.escalated_at = patch.escalatedAt;
    if (patch.escalatedBy !== undefined) updatePayload.escalated_by = patch.escalatedBy;
    if (patch.escalationReason !== undefined) updatePayload.escalation_reason = patch.escalationReason;
    if (patch.firstResponseAt !== undefined) updatePayload.first_response_at = patch.firstResponseAt;
    if (patch.slaDueAt !== undefined) updatePayload.sla_due_at = patch.slaDueAt;
    if (patch.resolvedAt !== undefined) updatePayload.resolved_at = patch.resolvedAt;
    if (patch.closedAt !== undefined) updatePayload.closed_at = patch.closedAt;
    if (patch.resolutionSummary !== undefined) updatePayload.resolution_summary = patch.resolutionSummary;
    if (patch.resolutionTimeMinutes !== undefined) {
      updatePayload.resolution_time_minutes = patch.resolutionTimeMinutes;
    }

    const { data, error } = await supabase
      .from('support_tickets')
      .update(updatePayload)
      .eq('id', ticketId)
      .select(TICKET_SELECT)
      .single();

    if (error) throw new Error(`Failed to update support ticket: ${error.message}`);
    return mapTicketRow(data);
  },

  async addMessage(record: CreateMessageRecord): Promise<SupportMessage> {
    const { data, error } = await supabase
      .from('support_messages')
      .insert({
        ticket_id: record.ticketId,
        sender_id: record.senderId,
        sender_role: record.senderRole,
        message_type: record.messageType,
        channel: record.channel,
        body: record.body,
        is_internal: record.isInternal,
        external_message_id: record.externalMessageId ?? null,
        metadata: record.metadata ?? {},
      })
      .select('*, sender:users!support_messages_sender_id_fkey (email)')
      .single();

    if (error) throw new Error(`Failed to add support message: ${error.message}`);
    return mapMessageRow(data);
  },

  async listMessages(ticketId: string, includeInternal: boolean): Promise<SupportMessage[]> {
    let query = supabase
      .from('support_messages')
      .select('*, sender:users!support_messages_sender_id_fkey (email)')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true });

    if (!includeInternal) {
      query = query.eq('is_internal', false);
    }

    const { data, error } = await query;
    if (error) throw new Error(`Failed to list support messages: ${error.message}`);
    return (data ?? []).map(mapMessageRow);
  },

  async addAttachments(records: CreateAttachmentRecord[]): Promise<SupportAttachment[]> {
    if (records.length === 0) return [];
    const { data, error } = await supabase
      .from('support_attachments')
      .insert(
        records.map((r) => ({
          ticket_id: r.ticketId,
          message_id: r.messageId,
          media_asset_id: r.mediaAssetId,
          file_url: r.fileUrl,
          file_name: r.fileName,
          mime_type: r.mimeType,
          file_size_bytes: r.fileSizeBytes,
          uploaded_by: r.uploadedBy,
        })),
      )
      .select('*');

    if (error) throw new Error(`Failed to save support attachments: ${error.message}`);
    return (data ?? []).map(mapAttachmentRow);
  },

  async listAttachments(ticketId: string): Promise<SupportAttachment[]> {
    const { data, error } = await supabase
      .from('support_attachments')
      .select('*')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true });

    if (error) throw new Error(`Failed to list support attachments: ${error.message}`);
    return (data ?? []).map(mapAttachmentRow);
  },

  async addHistory(record: CreateHistoryRecord): Promise<SupportStatusHistoryEntry> {
    const { data, error } = await supabase
      .from('support_status_history')
      .insert({
        ticket_id: record.ticketId,
        actor_id: record.actorId,
        actor_role: record.actorRole,
        action: record.action,
        from_value: record.fromValue ?? null,
        to_value: record.toValue ?? null,
        note: record.note ?? null,
      })
      .select('*, actor:users!support_status_history_actor_id_fkey (email)')
      .single();

    if (error) throw new Error(`Failed to add support history: ${error.message}`);
    return mapHistoryRow(data);
  },

  async listHistory(ticketId: string): Promise<SupportStatusHistoryEntry[]> {
    const { data, error } = await supabase
      .from('support_status_history')
      .select('*, actor:users!support_status_history_actor_id_fkey (email)')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true });

    if (error) throw new Error(`Failed to list support history: ${error.message}`);
    return (data ?? []).map(mapHistoryRow);
  },

  async logCommunicationDelivery(
    record: CreateCommunicationDeliveryRecord,
  ): Promise<CommunicationDelivery> {
    const { data, error } = await supabase
      .from('communication_deliveries')
      .insert({
        ticket_id: record.ticketId,
        user_id: record.userId,
        channel: record.channel,
        recipient: record.recipient,
        template_key: record.templateKey ?? null,
        status: record.status,
        provider_message_id: record.providerMessageId ?? null,
        error_message: record.errorMessage ?? null,
        metadata: record.metadata ?? {},
      })
      .select('*')
      .single();

    if (error) throw new Error(`Failed to log communication delivery: ${error.message}`);
    return mapDeliveryRow(data);
  },

  async listDeliveriesByTicket(ticketId: string): Promise<CommunicationDelivery[]> {
    const { data, error } = await supabase
      .from('communication_deliveries')
      .select('*')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false });

    if (error) throw new Error(`Failed to list ticket deliveries: ${error.message}`);
    return (data ?? []).map(mapDeliveryRow);
  },

  async listDeliveriesByUser(userId: string, limit = 100): Promise<CommunicationDelivery[]> {
    const { data, error } = await supabase
      .from('communication_deliveries')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw new Error(`Failed to list user communication deliveries: ${error.message}`);
    return (data ?? []).map(mapDeliveryRow);
  },

  async getDashboardMetrics(adminUserId: string): Promise<AdminSupportDashboardMetrics> {
    const { data, error } = await supabase
      .from('support_tickets')
      .select(
        'status, assigned_admin_id, sla_due_at, first_response_at, resolution_time_minutes, created_at',
      );

    if (error) throw new Error(`Failed to compute support dashboard metrics: ${error.message}`);

    const rows = data ?? [];
    const nowMs = Date.now();
    let openCount = 0;
    let inProgressCount = 0;
    let awaitingCustomerCount = 0;
    let escalatedCount = 0;
    let resolvedCount = 0;
    let assignedToMeCount = 0;
    let unassignedCount = 0;
    let slaBreachedCount = 0;
    let firstResponseTotal = 0;
    let firstResponseCount = 0;
    let resolutionTotal = 0;
    let resolutionCount = 0;

    for (const r of rows) {
      const isActive = r.status !== 'resolved' && r.status !== 'closed';
      if (r.status === 'open') openCount++;
      if (r.status === 'in_progress') inProgressCount++;
      if (r.status === 'awaiting_customer') awaitingCustomerCount++;
      if (r.status === 'escalated') escalatedCount++;
      if (r.status === 'resolved' || r.status === 'closed') resolvedCount++;

      if (isActive && r.assigned_admin_id === adminUserId) assignedToMeCount++;
      if (isActive && !r.assigned_admin_id) unassignedCount++;
      if (isActive && r.sla_due_at && new Date(r.sla_due_at).getTime() < nowMs) {
        slaBreachedCount++;
      }

      if (r.first_response_at && r.created_at) {
        const diffMins = Math.max(
          0,
          Math.round(
            (new Date(r.first_response_at).getTime() - new Date(r.created_at).getTime()) /
              60_000,
          ),
        );
        firstResponseTotal += diffMins;
        firstResponseCount++;
      }

      if (typeof r.resolution_time_minutes === 'number') {
        resolutionTotal += r.resolution_time_minutes;
        resolutionCount++;
      }
    }

    return {
      openCount,
      inProgressCount,
      awaitingCustomerCount,
      escalatedCount,
      resolvedCount,
      assignedToMeCount,
      unassignedCount,
      slaBreachedCount,
      avgFirstResponseMinutes:
        firstResponseCount > 0 ? Math.round(firstResponseTotal / firstResponseCount) : null,
      avgResolutionMinutes:
        resolutionCount > 0 ? Math.round(resolutionTotal / resolutionCount) : null,
    };
  },

  async listTicketsByUserId(userId: string, limit = 50): Promise<SupportTicket[]> {
    const { data, error } = await supabase
      .from('support_tickets')
      .select(TICKET_SELECT)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw new Error(`Failed to list user tickets: ${error.message}`);
    return (data ?? []).map(mapTicketRow);
  },
});
