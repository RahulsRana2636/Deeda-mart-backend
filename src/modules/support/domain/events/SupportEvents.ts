export const SUPPORT_EVENTS = {
  TICKET_CREATED: 'support.ticket_created',
  TICKET_REPLIED: 'support.ticket_replied',
  TICKET_STATUS_UPDATED: 'support.ticket_status_updated',
  TICKET_ASSIGNED: 'support.ticket_assigned',
  TICKET_ESCALATED: 'support.ticket_escalated',
  TICKET_RESOLVED: 'support.ticket_resolved',
} as const;

export interface SupportTicketCreatedPayload {
  ticketId: string;
  ticketNumber: string;
  userId: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string | null;
  category: string;
  priority: string;
  subject: string;
  slaDueAt: string | null;
  guestRawToken?: string;
}

export interface SupportTicketRepliedPayload {
  ticketId: string;
  ticketNumber: string;
  messageId: string;
  senderRole: 'customer' | 'guest' | 'admin' | 'system';
  senderName: string;
  isInternal: boolean;
  recipientUserId: string | null;
  recipientEmail: string;
  recipientName: string;
  recipientPhone: string | null;
  subject: string;
  messagePreview: string;
  guestRawToken?: string;
}

export interface SupportTicketStatusUpdatedPayload {
  ticketId: string;
  ticketNumber: string;
  userId: string | null;
  contactEmail: string;
  contactName: string;
  previousStatus: string;
  newStatus: string;
  subject: string;
}

export interface SupportTicketAssignedPayload {
  ticketId: string;
  ticketNumber: string;
  assignedAdminId: string;
  assignedByUserId: string;
  subject: string;
  priority: string;
}

export interface SupportTicketEscalatedPayload {
  ticketId: string;
  ticketNumber: string;
  userId: string | null;
  contactEmail: string;
  contactName: string;
  escalatedBy: string;
  reason: string;
  priority: string;
  subject: string;
}

export interface SupportTicketResolvedPayload {
  ticketId: string;
  ticketNumber: string;
  userId: string | null;
  contactEmail: string;
  contactName: string;
  contactPhone: string | null;
  subject: string;
  resolutionSummary: string;
  resolutionTimeMinutes: number;
}
