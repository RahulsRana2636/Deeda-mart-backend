import type { NotificationRepository } from '../ports/NotificationRepository.js';
import type { UnreadCountDTO } from '../dto/NotificationDTO.js';
import { getAllowedRecipientRolesForUser } from '../../domain/entities/Notification.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import { ForbiddenError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetUnreadNotificationCountDependencies {
  notificationRepository: NotificationRepository;
}

export type GetUnreadNotificationCountUseCase = (params: {
  userId: string;
  userRole: string;
  role?: RecipientRole;
}) => Promise<UnreadCountDTO>;

export const createGetUnreadNotificationCount = ({
  notificationRepository,
}: GetUnreadNotificationCountDependencies): GetUnreadNotificationCountUseCase => {
  return async ({ userId, userRole, role }): Promise<UnreadCountDTO> => {
    if (!userId) {
      throw new UnauthorizedError('Authentication required');
    }

    const allowedRoles = getAllowedRecipientRolesForUser(userRole);
    if (role && !allowedRoles.includes(role)) {
      throw new ForbiddenError(
        `Role "${userRole}" is not authorized to access "${role}" notifications`,
      );
    }

    return notificationRepository.countUnread(userId, allowedRoles, role);
  };
};
