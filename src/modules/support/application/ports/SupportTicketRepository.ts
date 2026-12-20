import type { PaginatedResult } from '../../../../shared/types/common.types.js';
import type {
  CommunicationDelivery,
  SupportAttachment,
  SupportHistoryAction,
  SupportMessage,
  SupportPriority,
  SupportStatus,
  SupportStatusHistoryEntry,
  SupportTicket,
} from '../../domain/entities/SupportTicket.js';
import type {
  AdminSupportDashboardMetrics,
  AdminTicketFilters,
  CustomerTicketFilters,
} from '../dto/SupportDTO.js';

export interface CreateTicketRecord {
  ticketNumber: string;
  userId: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string | null;
  guestAccessTokenHash: string | null;
  category: SupportTicket['category'];
  priority: SupportPriority;
  status: SupportStatus;
  sourceChannel: SupportTicket['sourceChannel'];
  subject: string;
  description: string;
  orderId: string | null;
  paymentId: string | null;
  returnId: string | null;
  disputeId: string | null;
  slaDueAt: string | null;
  metadata?: Record<string, unknown>;
}

export interface CreateMessageRecord {
  ticketId: string;
  senderId: string | null;
  senderRole: SupportMessage['senderRole'];
  messageType: SupportMessage['messageType'];
  channel: SupportMessage['channel'];
  body: string;
  isInternal: boolean;
  externalMessageId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface CreateAttachmentRecord {
  ticketId: string;
  messageId: string | null;
  mediaAssetId: string | null;
  fileUrl: string;
  fileName: string;
  mimeType: string | null;
  fileSizeBytes: number | null;
  uploadedBy: string | null;
}

export interface CreateHistoryRecord {
  ticketId: string;
  actorId: string | null;
  actorRole: string;
  action: SupportHistoryAction;
  fromValue?: string | null;
  toValue?: string | null;
  note?: string | null;
}

export interface CreateCommunicationDeliveryRecord {
  ticketId: string | null;
  userId: string | null;
  channel: CommunicationDelivery['channel'];
  recipient: string;
  templateKey?: string | null;
  status: CommunicationDelivery['status'];
  providerMessageId?: string | null;
  errorMessage?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SupportTicketRepository {
  createTicket(record: CreateTicketRecord): Promise<SupportTicket>;
  findById(ticketId: string): Promise<SupportTicket | null>;
  findByTicketNumber(ticketNumber: string): Promise<SupportTicket | null>;
  listByUser(
    userId: string,
    filters: CustomerTicketFilters,
  ): Promise<PaginatedResult<SupportTicket>>;
  listForAdmin(filters: AdminTicketFilters): Promise<PaginatedResult<SupportTicket>>;
  updateTicket(
    ticketId: string,
    patch: Partial<{
      status: SupportStatus;
      priority: SupportPriority;
      assignedAdminId: string | null;
      assignedAt: string | null;
      escalatedAt: string | null;
      escalatedBy: string | null;
      escalationReason: string | null;
      firstResponseAt: string | null;
      slaDueAt: string | null;
      resolvedAt: string | null;
      closedAt: string | null;
      resolutionSummary: string | null;
      resolutionTimeMinutes: number | null;
    }>,
  ): Promise<SupportTicket>;

  addMessage(record: CreateMessageRecord): Promise<SupportMessage>;
  listMessages(ticketId: string, includeInternal: boolean): Promise<SupportMessage[]>;

  addAttachments(records: CreateAttachmentRecord[]): Promise<SupportAttachment[]>;
  listAttachments(ticketId: string): Promise<SupportAttachment[]>;

  addHistory(record: CreateHistoryRecord): Promise<SupportStatusHistoryEntry>;
  listHistory(ticketId: string): Promise<SupportStatusHistoryEntry[]>;

  logCommunicationDelivery(
    record: CreateCommunicationDeliveryRecord,
  ): Promise<CommunicationDelivery>;
  listDeliveriesByTicket(ticketId: string): Promise<CommunicationDelivery[]>;
  listDeliveriesByUser(userId: string, limit?: number): Promise<CommunicationDelivery[]>;

  getDashboardMetrics(adminUserId: string): Promise<AdminSupportDashboardMetrics>;
  listTicketsByUserId(userId: string, limit?: number): Promise<SupportTicket[]>;
}
