import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreateEmailLogParams,
  EmailLogRepository,
  PaginatedEmailLogs,
} from '../../application/ports/EmailLogRepository.js';
import type { GetEmailLogsQuery } from '../../application/dto/EmailNotificationDTO.js';
import type { EmailJob } from '../../domain/entities/EmailJob.js';
import { logger } from '../../../../shared/logger/Logger.js';

const mapRowToEmailJob = (row: any): EmailJob => ({
  id: row.id,
  eventName: row.event_name,
  recipientEmail: row.recipient_email,
  recipientRole: row.recipient_role,
  templateName: row.template_name,
  subject: row.subject,
  payload: row.payload || {},
  status: row.status,
  attempts: Number(row.attempts ?? 0),
  maxAttempts: Number(row.max_attempts ?? 5),
  nextRetryAt: row.next_retry_at,
  provider: row.provider || 'nodemailer',
  providerMessageId: row.provider_message_id ?? null,
  lastError: row.last_error ?? null,
  idempotencyKey: row.idempotency_key ?? null,
  correlationId: row.correlation_id ?? null,
  sentAt: row.sent_at ?? null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const createSupabaseEmailLogRepository = (
  supabase: SupabaseClient,
): EmailLogRepository => ({
  async findById(id: string): Promise<EmailJob | null> {
    const { data, error } = await supabase
      .from('email_logs')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to fetch email log ${id}: ${error.message}`);
    }
    return data ? mapRowToEmailJob(data) : null;
  },

  async findByIdempotencyKey(idempotencyKey: string): Promise<EmailJob | null> {
    const { data, error } = await supabase
      .from('email_logs')
      .select('*')
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();

    if (error) {
      logger.warn('Failed to query email_logs by idempotency_key', {
        idempotencyKey,
        error: error.message,
      });
      return null;
    }
    return data ? mapRowToEmailJob(data) : null;
  },

  async create(params: CreateEmailLogParams): Promise<EmailJob | null> {
    const { data, error } = await supabase
      .from('email_logs')
      .insert({
        event_name: params.eventName,
        recipient_email: params.recipientEmail,
        recipient_role: params.recipientRole,
        template_name: params.templateName,
        subject: params.subject,
        payload: params.payload,
        status: params.status || 'pending',
        max_attempts: params.maxAttempts ?? 5,
        provider: params.provider || 'nodemailer',
        idempotency_key: params.idempotencyKey || null,
        correlation_id: params.correlationId || null,
      })
      .select('*')
      .single();

    if (error) {
      // Unique idempotency_key violation (23505): treat as duplicate no-op
      if (error.code === '23505') {
        return null;
      }
      throw new Error(`Failed to insert email log: ${error.message}`);
    }

    return mapRowToEmailJob(data);
  },

  async markSent(
    id: string,
    attempts: number,
    providerMessageId: string | null,
  ): Promise<void> {
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('email_logs')
      .update({
        status: 'sent',
        attempts,
        provider_message_id: providerMessageId,
        last_error: null,
        sent_at: now,
        updated_at: now,
      })
      .eq('id', id);

    if (error) {
      logger.error('Failed to mark email log as sent', { id, error: error.message });
    }
  },

  async markFailed(
    id: string,
    attempts: number,
    errorMessage: string,
    nextRetryAt: string,
    deadLetter: boolean,
  ): Promise<void> {
    const { error } = await supabase
      .from('email_logs')
      .update({
        status: deadLetter ? 'dead_letter' : 'failed',
        attempts,
        last_error: errorMessage.slice(0, 1000),
        next_retry_at: nextRetryAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      logger.error('Failed to mark email log as failed', { id, error: error.message });
    }
  },

  async claimDueRetries(limit: number): Promise<EmailJob[]> {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('email_logs')
      .select('*')
      .in('status', ['pending', 'failed'])
      .lte('next_retry_at', nowIso)
      .order('next_retry_at', { ascending: true })
      .limit(limit);

    if (error || !Array.isArray(data) || data.length === 0) {
      if (error) {
        logger.warn('Failed to fetch due email retries', { error: error.message });
      }
      return [];
    }

    const claimed: EmailJob[] = [];
    for (const row of data) {
      if (Number(row.attempts) >= Number(row.max_attempts)) {
        continue;
      }
      const { data: locked, error: lockErr } = await supabase
        .from('email_logs')
        .update({
          status: 'processing',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .in('status', ['pending', 'failed'])
        .select('*')
        .maybeSingle();

      if (!lockErr && locked) {
        claimed.push(mapRowToEmailJob(locked));
      }
    }

    return claimed;
  },

  async resetForManualRetry(id: string): Promise<EmailJob | null> {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('email_logs')
      .update({
        status: 'pending',
        next_retry_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to reset email log ${id}: ${error.message}`);
    }
    return data ? mapRowToEmailJob(data) : null;
  },

  async findPaginated(query: GetEmailLogsQuery): Promise<PaginatedEmailLogs> {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 10));
    const offset = (page - 1) * limit;

    let req = supabase
      .from('email_logs')
      .select('*', { count: 'exact' });

    if (query.status) {
      req = req.eq('status', query.status);
    }
    if (query.eventName) {
      req = req.eq('event_name', query.eventName);
    }
    if (query.recipientEmail) {
      req = req.ilike('recipient_email', `%${query.recipientEmail.trim()}%`);
    }

    const { data, count, error } = await req
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      throw new Error(`Failed to query email logs: ${error.message}`);
    }

    const total = count || 0;
    return {
      logs: (data || []).map(mapRowToEmailJob),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },
});
