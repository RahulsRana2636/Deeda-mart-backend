import type { NotificationRepository } from '../ports/NotificationRepository.js';
import {
  REALTIME_EVENTS,
  type RealtimeNotifierPort,
} from '../ports/RealtimeNotifierPort.js';
import {
  getAllowedRecipientRolesForUser,
  type InAppNotification,
} from '../../domain/entities/Notification.js';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface MarkNotificationAsReadDependencies {
  notificationRepository: NotificationRepository;
  realtimeNotifier?: RealtimeNotifierPort;
}

export type MarkNotificationAsReadUseCase = (params: {
  notificationId: string;
  userId: string;
  userRole: string;
}) => Promise<InAppNotification>;

export const createMarkNotificationAsRead = ({
  notificationRepository,
  realtimeNotifier,
}: MarkNotificationAsReadDependencies): MarkNotificationAsReadUseCase => {
  return async ({ notificationId, userId, userRole }): Promise<InAppNotification> => {
    if (!userId) {
      throw new UnauthorizedError('Authentication required');
    }
    if (!notificationId || !notificationId.trim()) {
      throw new ValidationError('Notification ID is required');
    }

    const allowedRoles = getAllowedRecipientRolesForUser(userRole);
    const updated = await notificationRepository.markAsRead(
      notificationId.trim(),
      userId,
      allowedRoles,
    );

    if (!updated) {
      throw new NotFoundError('Notification not found or inaccessible');
    }

    if (realtimeNotifier) {
      const counts = await notificationRepository.countUnread(
        userId,
        [updated.recipientRole],
        updated.recipientRole,
      );
      realtimeNotifier.emitToUser(userId, REALTIME_EVENTS.NOTIFICATION_READ, {
        notificationId: updated.id,
        role: updated.recipientRole,
        unreadCount: counts.totalUnread,
        byCategory: counts.byCategory,
      });
      realtimeNotifier.emitToUser(userId, REALTIME_EVENTS.UNREAD_COUNT, {
        role: updated.recipientRole,
        totalUnread: counts.totalUnread,
        byCategory: counts.byCategory,
      });
    }

    return updated;
  };
};
