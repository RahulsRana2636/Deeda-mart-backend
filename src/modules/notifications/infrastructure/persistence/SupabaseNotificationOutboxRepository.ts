import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  EnqueueOutboxParams,
  NotificationOutboxRepository,
} from '../../application/ports/NotificationOutboxRepository.js';
import type { NotificationOutboxJob } from '../../domain/entities/Notification.js';
import { logger } from '../../../../shared/logger/Logger.js';

const mapRowToOutboxJob = (row: any): NotificationOutboxJob => ({
  id: row.id,
  eventName: row.event_name,
  payload: row.payload || {},
  status: row.status,
  attempts: Number(row.attempts ?? 0),
  maxAttempts: Number(row.max_attempts ?? 5),
  nextRetryAt: row.next_retry_at,
  lastError: row.last_error ?? null,
  idempotencyKey: row.idempotency_key ?? null,
  processedAt: row.processed_at ?? null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const createSupabaseNotificationOutboxRepository = (
  supabase: SupabaseClient,
): NotificationOutboxRepository => ({
  async enqueue(params: EnqueueOutboxParams): Promise<NotificationOutboxJob | null> {
    const { data, error } = await supabase
      .from('notification_outbox')
      .insert({
        event_name: params.eventName,
        payload: params.payload,
        status: 'pending',
        max_attempts: params.maxAttempts ?? 5,
        idempotency_key: params.idempotencyKey || null,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return null;
      }
      throw new Error(`Failed to enqueue notification outbox job: ${error.message}`);
    }
    return mapRowToOutboxJob(data);
  },

  async claimDueJobs(limit: number): Promise<NotificationOutboxJob[]> {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('notification_outbox')
      .select('*')
      .in('status', ['pending', 'failed'])
      .lte('next_retry_at', nowIso)
      .order('next_retry_at', { ascending: true })
      .limit(limit);

    if (error || !Array.isArray(data) || data.length === 0) {
      if (error) {
        logger.warn('Failed to fetch due notification outbox jobs', { error: error.message });
      }
      return [];
    }

    const claimed: NotificationOutboxJob[] = [];
    for (const row of data) {
      if (Number(row.attempts) >= Number(row.max_attempts)) continue;
      const { data: locked, error: lockErr } = await supabase
        .from('notification_outbox')
        .update({
          status: 'processing',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .in('status', ['pending', 'failed'])
        .select('*')
        .maybeSingle();

      if (!lockErr && locked) {
        claimed.push(mapRowToOutboxJob(locked));
      }
    }

    return claimed;
  },

  async markCompleted(id: string): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error } = await supabase
      .from('notification_outbox')
      .update({
        status: 'completed',
        processed_at: nowIso,
        last_error: null,
        updated_at: nowIso,
      })
      .eq('id', id);

    if (error) {
      logger.error('Failed to mark notification outbox job completed', { id, error: error.message });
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
      .from('notification_outbox')
      .update({
        status: deadLetter ? 'dead_letter' : 'failed',
        attempts,
        last_error: errorMessage.slice(0, 1000),
        next_retry_at: nextRetryAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      logger.error('Failed to mark notification outbox job failed', { id, error: error.message });
    }
  },

  async listJobs(params) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from('notification_outbox')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (params.status && params.status !== 'all') {
      query = query.eq('status', params.status.trim());
    }
    if (params.eventName && params.eventName.trim()) {
      query = query.ilike('event_name', `%${params.eventName.trim()}%`);
    }

    const { data, error, count } = await query.range(from, to);
    if (error) {
      throw new Error(`Failed to list notification outbox jobs: ${error.message}`);
    }

    const total = count || 0;
    return {
      items: (data || []).map(mapRowToOutboxJob),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async requeueJob(id: string): Promise<NotificationOutboxJob | null> {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('notification_outbox')
      .update({
        status: 'pending',
        attempts: 0,
        next_retry_at: nowIso,
        last_error: null,
        updated_at: nowIso,
      })
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to requeue outbox job: ${error.message}`);
    }
    return data ? mapRowToOutboxJob(data) : null;
  },
});
