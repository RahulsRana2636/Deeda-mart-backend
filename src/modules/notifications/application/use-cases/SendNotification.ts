import type { NotificationRepository } from '../ports/NotificationRepository.js';
import type { NotificationPreferenceRepository } from '../ports/NotificationPreferenceRepository.js';
import {
  REALTIME_EVENTS,
  type RealtimeNotifierPort,
} from '../ports/RealtimeNotifierPort.js';
import type { SendNotificationEmailUseCase } from './SendNotificationEmail.js';
import type {
  SendNotificationInput,
  SendNotificationResult,
} from '../dto/NotificationDTO.js';
import { renderEmailByTemplate } from '../../infrastructure/templates/templateRegistry.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface SendNotificationDependencies {
  notificationRepository?: NotificationRepository;
  preferenceRepository?: NotificationPreferenceRepository;
  realtimeNotifier?: RealtimeNotifierPort;
  sendNotificationEmail?: SendNotificationEmailUseCase;
}

export type SendNotificationUseCase = (
  input: SendNotificationInput,
) => Promise<SendNotificationResult>;

/**
 * Coordinates preference-aware persistence, Socket.IO real-time push, and email delivery
 * for a single recipient notification.
 */
export const createSendNotification = ({
  notificationRepository,
  preferenceRepository,
  realtimeNotifier,
  sendNotificationEmail,
}: SendNotificationDependencies): SendNotificationUseCase => {
  return async (input: SendNotificationInput): Promise<SendNotificationResult> => {
    let inAppEnabled = true;
    let emailEnabled = true;
    let realtimeToastEnabled = true;

    if (input.userId && preferenceRepository) {
      try {
        const pref = await preferenceRepository.findByUserAndCategory(
          input.userId,
          input.category,
        );
        if (pref) {
          inAppEnabled = pref.inAppEnabled;
          emailEnabled = pref.emailEnabled;
          realtimeToastEnabled = pref.realtimeToastEnabled;
        }
      } catch (err) {
        logger.warn('Failed to load notification preference; defaulting to enabled', {
          userId: input.userId,
          category: input.category,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    let persistedNotification = null;
    let inAppStatus: SendNotificationResult['inAppStatus'] = 'skipped_no_user';
    let realtimeDelivered = false;

    if (input.skipInApp) {
      inAppStatus = 'skipped_preference';
    } else if (input.userId && notificationRepository) {
      if (!inAppEnabled) {
        inAppStatus = 'skipped_preference';
      } else {
        try {
          const res = await notificationRepository.create({
            userId: input.userId,
            recipientRole: input.recipientRole,
            category: input.category,
            eventName: input.eventName,
            title: input.title,
            message: input.message,
            priority: input.priority || 'normal',
            actionUrl: input.actionUrl ?? null,
            entityType: input.entityType ?? null,
            entityId: input.entityId ?? null,
            metadata: input.metadata || {},
            idempotencyKey: input.idempotencyKey ?? null,
            correlationId: input.correlationId ?? null,
          });

          if (!res.created || !res.notification) {
            inAppStatus = 'skipped_duplicate';
          } else {
            persistedNotification = res.notification;
            inAppStatus = 'persisted';

            if (realtimeNotifier) {
              let totalUnread = 1;
              let byCategory: Record<string, number> = { [input.category]: 1 };
              try {
                const counts = await notificationRepository.countUnread(
                  input.userId,
                  [input.recipientRole],
                  input.recipientRole,
                );
                totalUnread = counts.totalUnread;
                byCategory = counts.byCategory;
              } catch {
                // Keep optimistic count if count query fails transiently
              }

              realtimeDelivered = realtimeNotifier.emitToUser(
                input.userId,
                REALTIME_EVENTS.NOTIFICATION_NEW,
                {
                  notification: persistedNotification,
                  role: input.recipientRole,
                  unreadCount: totalUnread,
                  byCategory,
                  showToast: realtimeToastEnabled,
                },
              );

              realtimeNotifier.emitToUser(
                input.userId,
                REALTIME_EVENTS.UNREAD_COUNT,
                {
                  role: input.recipientRole,
                  totalUnread,
                  byCategory,
                },
              );
            }
          }
        } catch (err) {
          inAppStatus = 'failed';
          logger.error('Failed to persist in-app notification', err, {
            eventName: input.eventName,
            userId: input.userId,
            recipientRole: input.recipientRole,
          });
        }
      }
    }

    let emailStatus: string | undefined;
    if (input.email?.recipientEmail && sendNotificationEmail) {
      const shouldSendEmail = Boolean(input.email.forceEmail) || emailEnabled;
      if (!shouldSendEmail) {
        emailStatus = 'skipped_preference';
      } else {
        try {
          const rendered = renderEmailByTemplate(
            input.email.templateName,
            input.email.payload,
          );
          const emailRes = await sendNotificationEmail({
            eventName: input.eventName,
            recipientEmail: input.email.recipientEmail,
            recipientRole: input.recipientRole,
            templateName: input.email.templateName,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            payload: input.email.payload,
            idempotencyKey: input.email.idempotencyKey ?? input.idempotencyKey,
            correlationId: input.correlationId,
          });
          emailStatus = emailRes.status;
        } catch (err) {
          emailStatus = 'failed';
          logger.error('Failed to dispatch notification email', err, {
            eventName: input.eventName,
            templateName: input.email.templateName,
          });
        }
      }
    }

    return {
      notification: persistedNotification,
      inAppStatus,
      realtimeDelivered,
      emailStatus,
    };
  };
};
