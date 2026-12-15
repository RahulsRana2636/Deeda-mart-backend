import { calculateNextRetryAt, type EmailJob } from '../../domain/entities/EmailJob.js';
import type { EmailLogRepository } from '../ports/EmailLogRepository.js';
import type { EmailTransportPort } from '../ports/EmailTransportPort.js';
import type { EmailAttachmentResolver } from '../dto/EmailNotificationDTO.js';
import { renderEmailByTemplate } from '../../infrastructure/templates/templateRegistry.js';
import { NotFoundError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface RetryEmailLogDependencies {
  emailLogRepository: EmailLogRepository;
  emailTransport: EmailTransportPort;
  attachmentResolver?: EmailAttachmentResolver;
}

export type RetryEmailLogUseCase = (id: string) => Promise<EmailJob>;

export const createRetryEmailLog = ({
  emailLogRepository,
  emailTransport,
  attachmentResolver,
}: RetryEmailLogDependencies): RetryEmailLogUseCase => {
  return async (id: string): Promise<EmailJob> => {
    if (!id || id.trim() === '') {
      throw new ValidationError('Email log ID is required');
    }

    const existing = await emailLogRepository.findById(id.trim());
    if (!existing) {
      throw new NotFoundError(`Email log ${id} not found`);
    }

    const resetJob = (await emailLogRepository.resetForManualRetry(existing.id)) || existing;
    const rendered = renderEmailByTemplate(resetJob.templateName, resetJob.payload);
    const nextAttemptCount = resetJob.attempts + 1;

    try {
      const attachments = attachmentResolver
        ? await attachmentResolver(resetJob.payload || {}).catch(() => undefined)
        : undefined;
      const result = await emailTransport.sendMail({
        to: resetJob.recipientEmail,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        attachments,
      });

      await emailLogRepository.markSent(resetJob.id, nextAttemptCount, result.messageId);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const deadLetter = nextAttemptCount >= resetJob.maxAttempts;
      await emailLogRepository.markFailed(
        resetJob.id,
        nextAttemptCount,
        errorMessage,
        calculateNextRetryAt(nextAttemptCount),
        deadLetter,
      );
    }

    return (await emailLogRepository.findById(resetJob.id)) || resetJob;
  };
};
