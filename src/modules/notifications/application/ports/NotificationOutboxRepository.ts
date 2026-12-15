import type { NotificationOutboxJob } from '../../domain/entities/Notification.js';

export interface EnqueueOutboxParams {
  eventName: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  idempotencyKey?: string | null;
}

export interface NotificationOutboxRepository {
  enqueue(params: EnqueueOutboxParams): Promise<NotificationOutboxJob | null>;
  claimDueJobs(limit: number): Promise<NotificationOutboxJob[]>;
  markCompleted(id: string): Promise<void>;
  markFailed(
    id: string,
    attempts: number,
    errorMessage: string,
    nextRetryAt: string,
    deadLetter: boolean,
  ): Promise<void>;
  listJobs?(params: {
    status?: string;
    eventName?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    items: NotificationOutboxJob[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>;
  requeueJob?(id: string): Promise<NotificationOutboxJob | null>;
}
