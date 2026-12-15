import { calculateNextRetryAt } from '../../domain/entities/EmailJob.js';
import type { EmailLogRepository } from '../ports/EmailLogRepository.js';
import type { EmailAttachment, EmailTransportPort } from '../ports/EmailTransportPort.js';
import type {
  EmailAttachmentResolver,
  SendNotificationEmailInput,
  SendNotificationEmailResult,
} from '../dto/EmailNotificationDTO.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface SendNotificationEmailDependencies {
  emailLogRepository: EmailLogRepository;
  emailTransport: EmailTransportPort;
  defaultMaxAttempts?: number;
  attachmentResolver?: EmailAttachmentResolver;
}

export type SendNotificationEmailUseCase = (
  input: SendNotificationEmailInput,
) => Promise<SendNotificationEmailResult>;

export const createSendNotificationEmail = ({
  emailLogRepository,
  emailTransport,
  defaultMaxAttempts = 5,
  attachmentResolver,
}: SendNotificationEmailDependencies): SendNotificationEmailUseCase => {
  return async (input: SendNotificationEmailInput): Promise<SendNotificationEmailResult> => {
    const recipient = input.recipientEmail?.trim();
    if (!recipient) {
      logger.warn('Skipping email notification: empty recipientEmail', {
        eventName: input.eventName,
        templateName: input.templateName,
      });
      return {
        emailLogId: null,
        status: 'failed',
        error: 'Recipient email is missing',
      };
    }

    const maxAttempts = input.maxAttempts ?? defaultMaxAttempts;

    try {
      if (input.idempotencyKey) {
        const existing = await emailLogRepository.findByIdempotencyKey(input.idempotencyKey);
        if (existing) {
          return {
            emailLogId: existing.id,
            status: 'skipped_duplicate',
            messageId: existing.providerMessageId,
          };
        }
      }

      let logId: string | null = null;
      try {
        const created = await emailLogRepository.create({
          eventName: input.eventName,
          recipientEmail: recipient,
          recipientRole: input.recipientRole,
          templateName: input.templateName,
          subject: input.subject,
          payload: input.payload,
          status: 'pending',
          maxAttempts,
          provider: 'nodemailer',
          idempotencyKey: input.idempotencyKey || null,
          correlationId: input.correlationId || null,
        });

        if (!created) {
          return {
            emailLogId: null,
            status: 'skipped_duplicate',
          };
        }
        logId = created.id;
      } catch (persistErr) {
        logger.error('Failed to persist email log (falling back to best-effort send)', persistErr, {
          eventName: input.eventName,
          recipientEmail: recipient,
        });
      }

      try {
        let resolvedAttachments: EmailAttachment[] | undefined = input.attachments;
        if ((!resolvedAttachments || resolvedAttachments.length === 0) && attachmentResolver) {
          resolvedAttachments = await attachmentResolver(input.payload || {}).catch(() => undefined);
        }

        const sendResult = await emailTransport.sendMail({
          to: recipient,
          subject: input.subject,
          html: input.html,
          text: input.text,
          attachments: resolvedAttachments,
        });

        if (logId) {
          await emailLogRepository.markSent(logId, 1, sendResult.messageId);
        }

        return {
          emailLogId: logId,
          status: 'sent',
          messageId: sendResult.messageId,
        };
      } catch (sendErr) {
        const errorMessage = sendErr instanceof Error ? sendErr.message : String(sendErr);
        const attempts = 1;
        const deadLetter = attempts >= maxAttempts;

        logger.error('Email delivery attempt failed', sendErr, {
          emailLogId: logId,
          eventName: input.eventName,
          recipientEmail: recipient,
          attempts,
          deadLetter,
        });

        if (logId) {
          await emailLogRepository.markFailed(
            logId,
            attempts,
            errorMessage,
            calculateNextRetryAt(attempts),
            deadLetter,
          );
        }

        return {
          emailLogId: logId,
          status: deadLetter ? 'dead_letter' : 'failed',
          error: errorMessage,
        };
      }
    } catch (unexpectedErr) {
      const errorMessage =
        unexpectedErr instanceof Error ? unexpectedErr.message : String(unexpectedErr);
      logger.error('Unexpected error in SendNotificationEmail', unexpectedErr, {
        eventName: input.eventName,
        recipientEmail: recipient,
      });
      return {
        emailLogId: null,
        status: 'failed',
        error: errorMessage,
      };
    }
  };
};
