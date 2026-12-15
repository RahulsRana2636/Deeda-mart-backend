import { calculateNextRetryAt } from '../../domain/entities/EmailJob.js';
import type { NotificationOutboxRepository } from '../ports/NotificationOutboxRepository.js';
import type { IEvent } from '../../../../infrastructure/messaging/EventBus.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface NotificationWorkerDependencies {
  outboxRepository: NotificationOutboxRepository;
  processEvent: (event: IEvent<any>) => Promise<void>;
  pollIntervalMs?: number;
  batchSize?: number;
}

export interface NotificationWorker {
  start(): void;
  stop(): void;
  runOnce(): Promise<number>;
}

/**
 * Background worker processing durable notification outbox jobs with exponential backoff.
 */
export const createNotificationWorker = ({
  outboxRepository,
  processEvent,
  pollIntervalMs = 15_000,
  batchSize = 25,
}: NotificationWorkerDependencies): NotificationWorker => {
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  const runOnce = async (): Promise<number> => {
    if (running) return 0;
    running = true;
    let processed = 0;

    try {
      const dueJobs = await outboxRepository.claimDueJobs(batchSize);
      for (const job of dueJobs) {
        processed += 1;
        const nextAttempt = job.attempts + 1;
        try {
          await processEvent({
            eventName: job.eventName,
            occurredOn: new Date(job.createdAt),
            payload: job.payload,
          });
          await outboxRepository.markCompleted(job.id);
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          const deadLetter = nextAttempt >= job.maxAttempts;
          await outboxRepository.markFailed(
            job.id,
            nextAttempt,
            errorMessage,
            calculateNextRetryAt(nextAttempt),
            deadLetter,
          );

          if (deadLetter) {
            logger.error('Notification outbox job moved to dead_letter', err, {
              outboxId: job.id,
              eventName: job.eventName,
            });
          }
        }
      }
    } catch (err) {
      logger.error('NotificationWorker cycle failed', err);
    } finally {
      running = false;
    }

    return processed;
  };

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void runOnce();
      }, pollIntervalMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      logger.info('NotificationWorker started', { pollIntervalMs });
    },

    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },

    runOnce,
  };
};
