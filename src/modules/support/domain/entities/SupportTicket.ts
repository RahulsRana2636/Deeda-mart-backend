import crypto from 'node:crypto';

export type SupportCategory =
  | 'order_issue'
  | 'payment_issue'
  | 'refund_issue'
  | 'delivery_shipping'
  | 'account_access'
  | 'product_inquiry'
  | 'technical_bug'
  | 'feedback'
  | 'other';

export type SupportPriority = 'low' | 'normal' | 'high' | 'urgent';

export type SupportStatus =
  | 'open'
  | 'in_progress'
  | 'awaiting_customer'
  | 'awaiting_internal'
  | 'escalated'
  | 'resolved'
  | 'closed';

export type SupportSourceChannel = 'web' | 'email' | 'sms' | 'whatsapp' | 'admin_created';

export type SupportMessageChannel = 'web' | 'email' | 'sms' | 'whatsapp' | 'system';

export type SupportSenderRole = 'customer' | 'guest' | 'admin' | 'system';

export type SupportMessageType = 'reply' | 'internal_note' | 'auto_response' | 'status_change';

export type SupportHistoryAction =
  | 'created'
  | 'status_changed'
  | 'priority_changed'
  | 'assigned'
  | 'escalated'
  | 'resolved'
  | 'reopened'
  | 'closed';

export type CommunicationChannel = 'email' | 'in_app' | 'sms' | 'whatsapp';

export type CommunicationDeliveryStatus = 'queued' | 'sent' | 'failed' | 'skipped_disabled';

export const SUPPORT_CATEGORIES: readonly SupportCategory[] = [
  'order_issue',
  'payment_issue',
  'refund_issue',
  'delivery_shipping',
  'account_access',
  'product_inquiry',
  'technical_bug',
  'feedback',
  'other',
] as const;

export const SUPPORT_PRIORITIES: readonly SupportPriority[] = [
  'low',
  'normal',
  'high',
  'urgent',
] as const;

export const SUPPORT_STATUSES: readonly SupportStatus[] = [
  'open',
  'in_progress',
  'awaiting_customer',
  'awaiting_internal',
  'escalated',
  'resolved',
  'closed',
] as const;

export const SUPPORT_SLA_HOURS: Record<SupportPriority, number> = {
  urgent: 4,
  high: 12,
  normal: 24,
  low: 48,
};

export interface SupportTicket {
  id: string;
  ticketNumber: string;
  userId: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string | null;
  guestAccessTokenHash: string | null;
  category: SupportCategory;
  priority: SupportPriority;
  status: SupportStatus;
  sourceChannel: SupportSourceChannel;
  subject: string;
  description: string;
  orderId: string | null;
  paymentId: string | null;
  returnId: string | null;
  disputeId: string | null;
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
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  // Optional enriched fields
  assignedAdminName?: string | null;
  customerName?: string | null;
  orderNumber?: string | null;
}

export interface SupportMessage {
  id: string;
  ticketId: string;
  senderId: string | null;
  senderRole: SupportSenderRole;
  senderName?: string | null;
  messageType: SupportMessageType;
  channel: SupportMessageChannel;
  body: string;
  isInternal: boolean;
  externalMessageId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  attachments?: SupportAttachment[];
}

export interface SupportAttachment {
  id: string;
  ticketId: string;
  messageId: string | null;
  mediaAssetId: string | null;
  fileUrl: string;
  fileName: string;
  mimeType: string | null;
  fileSizeBytes: number | null;
  uploadedBy: string | null;
  createdAt: string;
}

export interface SupportStatusHistoryEntry {
  id: string;
  ticketId: string;
  actorId: string | null;
  actorRole: string;
  actorName?: string | null;
  action: SupportHistoryAction;
  fromValue: string | null;
  toValue: string | null;
  note: string | null;
  createdAt: string;
}

export interface CommunicationDelivery {
  id: string;
  ticketId: string | null;
  userId: string | null;
  channel: CommunicationChannel;
  recipient: string;
  templateKey: string | null;
  status: CommunicationDeliveryStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export const generateTicketNumber = (date = new Date()): string => {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `SUP-${yyyy}${mm}${dd}-${rand}`;
};

export const generateGuestTrackingToken = (): { rawToken: string; tokenHash: string } => {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = hashGuestTrackingToken(rawToken);
  return { rawToken, tokenHash };
};

export const hashGuestTrackingToken = (rawToken: string): string =>
  crypto.createHash('sha256').update(rawToken.trim()).digest('hex');

export const computeSlaDueAt = (priority: SupportPriority, fromDate = new Date()): string => {
  const hours = SUPPORT_SLA_HOURS[priority] ?? 24;
  return new Date(fromDate.getTime() + hours * 3_600_000).toISOString();
};

export const calculateResolutionTimeMinutes = (
  createdAt: string | Date,
  resolvedAt: string | Date = new Date(),
): number => {
  const start = new Date(createdAt).getTime();
  const end = new Date(resolvedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return 0;
  }
  return Math.max(0, Math.round((end - start) / 60_000));
};

const ALLOWED_TRANSITIONS: Record<SupportStatus, readonly SupportStatus[]> = {
  open: ['in_progress', 'awaiting_customer', 'awaiting_internal', 'escalated', 'resolved', 'closed'],
  in_progress: ['awaiting_customer', 'awaiting_internal', 'escalated', 'resolved', 'closed'],
  awaiting_customer: ['in_progress', 'awaiting_internal', 'escalated', 'resolved', 'closed'],
  awaiting_internal: ['in_progress', 'awaiting_customer', 'escalated', 'resolved', 'closed'],
  escalated: ['in_progress', 'awaiting_customer', 'awaiting_internal', 'resolved', 'closed'],
  resolved: ['open', 'in_progress', 'closed'],
  closed: ['open'],
};

export const canTransitionSupportStatus = (
  from: SupportStatus,
  to: SupportStatus,
): boolean => {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
};

export const inferDefaultPriorityForCategory = (
  category: SupportCategory,
  requested?: SupportPriority,
): SupportPriority => {
  if (requested) return requested;
  if (category === 'payment_issue' || category === 'refund_issue') return 'high';
  return 'normal';
};
