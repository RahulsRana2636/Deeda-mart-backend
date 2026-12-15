import type { NotificationRepository } from '../ports/NotificationRepository.js';
import {
  REALTIME_EVENTS,
  type RealtimeNotifierPort,
} from '../ports/RealtimeNotifierPort.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import {
  getAllowedRecipientRolesForUser,
  isValidNotificationCategory,
  type NotificationCategory,
} from '../../domain/entities/Notification.js';
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface MarkAllNotificationsAsReadDependencies {
  notificationRepository: NotificationRepository;
  realtimeNotifier?: RealtimeNotifierPort;
}

export type MarkAllNotificationsAsReadUseCase = (params: {
  userId: string;
  userRole: string;
  role?: RecipientRole;
  category?: NotificationCategory;
}) => Promise<{ updatedCount: number }>;

export const createMarkAllNotificationsAsRead = ({
  notificationRepository,
  realtimeNotifier,
}: MarkAllNotificationsAsReadDependencies): MarkAllNotificationsAsReadUseCase => {
  return async ({ userId, userRole, role, category }): Promise<{ updatedCount: number }> => {
    if (!userId) {
      throw new UnauthorizedError('Authentication required');
    }

    const allowedRoles = getAllowedRecipientRolesForUser(userRole);
    if (role && !allowedRoles.includes(role)) {
      throw new ForbiddenError(
        `Role "${userRole}" is not authorized to modify "${role}" notifications`,
      );
    }

    if (category && !isValidNotificationCategory(category)) {
      throw new ValidationError(`Invalid notification category: ${category}`);
    }

    const updatedCount = await notificationRepository.markAllAsRead(userId, allowedRoles, {
      role,
      category,
    });

    if (realtimeNotifier) {
      const counts = await notificationRepository.countUnread(
        userId,
        role ? [role] : allowedRoles,
        role,
      );
      realtimeNotifier.emitToUser(userId, REALTIME_EVENTS.NOTIFICATION_ALL_READ, {
        role: role ?? null,
        category: category ?? null,
        unreadCount: counts.totalUnread,
        byCategory: counts.byCategory,
      });
      realtimeNotifier.emitToUser(userId, REALTIME_EVENTS.UNREAD_COUNT, {
        role: role ?? null,
        totalUnread: counts.totalUnread,
        byCategory: counts.byCategory,
      });
    }

    return { updatedCount };
  };
};
