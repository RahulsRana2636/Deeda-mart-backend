import type {
  CommunicationChannel,
  CommunicationDelivery,
  SupportAttachment,
  SupportCategory,
  SupportMessage,
  SupportMessageChannel,
  SupportPriority,
  SupportSourceChannel,
  SupportStatus,
  SupportStatusHistoryEntry,
  SupportTicket,
} from '../../domain/entities/SupportTicket.js';

export interface AttachmentInput {
  mediaAssetId?: string | null;
  fileUrl: string;
  fileName: string;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
}

export interface CreateSupportTicketInput {
  userId?: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone?: string | null;
  category: SupportCategory;
  priority?: SupportPriority;
  sourceChannel?: SupportSourceChannel;
  subject: string;
  description: string;
  orderId?: string | null;
  paymentId?: string | null;
  returnId?: string | null;
  disputeId?: string | null;
  attachments?: AttachmentInput[];
}

export interface AddTicketMessageInput {
  ticketId: string;
  senderId?: string | null;
  senderRole: 'customer' | 'guest' | 'admin' | 'system';
  senderName?: string;
  body: string;
  isInternal?: boolean;
  channel?: SupportMessageChannel;
  attachments?: AttachmentInput[];
}

export interface AdminTicketFilters {
  status?: SupportStatus;
  priority?: SupportPriority;
  category?: SupportCategory;
  assignedAdminId?: string;
  unassignedOnly?: boolean;
  escalatedOnly?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export interface CustomerTicketFilters {
  status?: SupportStatus;
  category?: SupportCategory;
  page?: number;
  limit?: number;
}

export interface SupportTicketDetailDTO {
  ticket: SupportTicket;
  messages: SupportMessage[];
  attachments: SupportAttachment[];
  history: SupportStatusHistoryEntry[];
  deliveries?: CommunicationDelivery[];
}

export interface AdminSupportDashboardMetrics {
  openCount: number;
  inProgressCount: number;
  awaitingCustomerCount: number;
  escalatedCount: number;
  resolvedCount: number;
  assignedToMeCount: number;
  unassignedCount: number;
  slaBreachedCount: number;
  avgFirstResponseMinutes: number | null;
  avgResolutionMinutes: number | null;
}

export interface CustomerCommunicationHistoryDTO {
  userId: string;
  tickets: SupportTicket[];
  deliveries: CommunicationDelivery[];
  totalTickets: number;
  openTickets: number;
}

export interface ChannelDispatchResult {
  channel: CommunicationChannel;
  delivered: boolean;
  skipped?: boolean;
  providerMessageId?: string | null;
  error?: string | null;
}
