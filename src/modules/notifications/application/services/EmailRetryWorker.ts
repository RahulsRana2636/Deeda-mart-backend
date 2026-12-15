import { calculateNextRetryAt } from '../../domain/entities/EmailJob.js';
import type { EmailLogRepository } from '../ports/EmailLogRepository.js';
import type { EmailTransportPort } from '../ports/EmailTransportPort.js';
import type { EmailAttachmentResolver } from '../dto/EmailNotificationDTO.js';
import { renderEmailByTemplate } from '../../infrastructure/templates/templateRegistry.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface EmailRetryWorkerDependencies {
  emailLogRepository: EmailLogRepository;
  emailTransport: EmailTransportPort;
  pollIntervalMs?: number;
  batchSize?: number;
  attachmentResolver?: EmailAttachmentResolver;
}

export interface EmailRetryWorker {
  start(): void;
  stop(): void;
  runOnce(): Promise<number>;
}

export const createEmailRetryWorker = ({
  emailLogRepository,
  emailTransport,
  pollIntervalMs = 30_000,
  batchSize = 20,
  attachmentResolver,
}: EmailRetryWorkerDependencies): EmailRetryWorker => {
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  const runOnce = async (): Promise<number> => {
    if (running) return 0;
    running = true;
    let processed = 0;

    try {
      const dueJobs = await emailLogRepository.claimDueRetries(batchSize);
      for (const job of dueJobs) {
        processed += 1;
        const nextAttempt = job.attempts + 1;

        try {
          const rendered = renderEmailByTemplate(job.templateName, job.payload);
          const attachments = attachmentResolver
            ? await attachmentResolver(job.payload || {}).catch(() => undefined)
            : undefined;
          const result = await emailTransport.sendMail({
            to: job.recipientEmail,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            attachments,
          });
          await emailLogRepository.markSent(job.id, nextAttempt, result.messageId);
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          const deadLetter = nextAttempt >= job.maxAttempts;
          await emailLogRepository.markFailed(
            job.id,
            nextAttempt,
            errorMessage,
            calculateNextRetryAt(nextAttempt),
            deadLetter,
          );

          if (deadLetter) {
            logger.error('Email job exhausted all retries and moved to dead_letter', err, {
              emailLogId: job.id,
              eventName: job.eventName,
              recipientEmail: job.recipientEmail,
            });
          }
        }
      }
    } catch (err) {
      logger.error('EmailRetryWorker cycle failed', err);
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
      logger.info('EmailRetryWorker started', { pollIntervalMs });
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
