import type { EmailJob, EmailStatus, RecipientRole } from '../../domain/entities/EmailJob.js';
import type { GetEmailLogsQuery } from '../dto/EmailNotificationDTO.js';

export interface CreateEmailLogParams {
  eventName: string;
  recipientEmail: string;
  recipientRole: RecipientRole;
  templateName: string;
  subject: string;
  payload: Record<string, unknown>;
  status?: EmailStatus;
  maxAttempts?: number;
  provider?: string;
  idempotencyKey?: string | null;
  correlationId?: string | null;
}

export interface PaginatedEmailLogs {
  logs: EmailJob[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface EmailLogRepository {
  findById(id: string): Promise<EmailJob | null>;
  findByIdempotencyKey(idempotencyKey: string): Promise<EmailJob | null>;
  create(params: CreateEmailLogParams): Promise<EmailJob | null>;
  markSent(id: string, attempts: number, providerMessageId: string | null): Promise<void>;
  markFailed(
    id: string,
    attempts: number,
    errorMessage: string,
    nextRetryAt: string,
    deadLetter: boolean,
  ): Promise<void>;
  claimDueRetries(limit: number): Promise<EmailJob[]>;
  resetForManualRetry(id: string): Promise<EmailJob | null>;
  findPaginated(query: GetEmailLogsQuery): Promise<PaginatedEmailLogs>;
}
