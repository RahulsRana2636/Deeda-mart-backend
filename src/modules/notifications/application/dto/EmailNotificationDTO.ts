import type { EmailStatus, RecipientRole } from '../../domain/entities/EmailJob.js';
import type { EmailAttachment } from '../ports/EmailTransportPort.js';

export type EmailAttachmentResolver = (
  payload: Record<string, unknown>,
) => Promise<EmailAttachment[]>;

export interface SendNotificationEmailInput {
  eventName: string;
  recipientEmail: string;
  recipientRole: RecipientRole;
  templateName: string;
  subject: string;
  html: string;
  text: string;
  payload: Record<string, unknown>;
  attachments?: EmailAttachment[];
  idempotencyKey?: string;
  correlationId?: string;
  maxAttempts?: number;
}

export interface SendNotificationEmailResult {
  emailLogId: string | null;
  status: EmailStatus | 'skipped_duplicate';
  messageId?: string | null;
  error?: string | null;
}

export interface GetEmailLogsQuery {
  page?: number;
  limit?: number;
  status?: EmailStatus;
  eventName?: string;
  recipientEmail?: string;
}
