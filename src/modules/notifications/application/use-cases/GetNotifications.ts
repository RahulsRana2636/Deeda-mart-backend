import type { NotificationRepository } from '../ports/NotificationRepository.js';
import type {
  GetNotificationsQuery,
  PaginatedNotificationsDTO,
} from '../dto/NotificationDTO.js';
import {
  getAllowedRecipientRolesForUser,
  isValidNotificationCategory,
} from '../../domain/entities/Notification.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface GetNotificationsDependencies {
  notificationRepository: NotificationRepository;
}

export type GetNotificationsUseCase = (
  query: GetNotificationsQuery,
) => Promise<PaginatedNotificationsDTO>;

export const createGetNotifications = ({
  notificationRepository,
}: GetNotificationsDependencies): GetNotificationsUseCase => {
  return async (query: GetNotificationsQuery): Promise<PaginatedNotificationsDTO> => {
    if (!query.userId) {
      throw new UnauthorizedError('Authentication required');
    }

    const allowedRoles = getAllowedRecipientRolesForUser(query.userRole);
    let requestedRole: RecipientRole | undefined = query.role;

    if (requestedRole && !allowedRoles.includes(requestedRole)) {
      throw new ForbiddenError(
        `Role "${query.userRole}" is not authorized to access "${requestedRole}" notifications`,
      );
    }

    if (query.category && !isValidNotificationCategory(query.category)) {
      throw new ValidationError(`Invalid notification category: ${query.category}`);
    }

    return notificationRepository.findPaginatedByUser({
      userId: query.userId,
      allowedRoles,
      role: requestedRole,
      category: query.category,
      isRead: query.isRead,
      search: query.search,
      page: query.page ?? 1,
      limit: query.limit ?? 10,
    });
  };
};
