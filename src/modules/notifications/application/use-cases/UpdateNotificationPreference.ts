import type { NotificationPreferenceRepository } from '../ports/NotificationPreferenceRepository.js';
import type { NotificationPreferenceUpdateInput } from '../dto/NotificationDTO.js';
import {
  getAllowedRecipientRolesForUser,
  getCategoriesForUserRoles,
  isValidNotificationCategory,
  type NotificationPreference,
} from '../../domain/entities/Notification.js';
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface UpdateNotificationPreferenceDependencies {
  preferenceRepository: NotificationPreferenceRepository;
}

export type UpdateNotificationPreferenceUseCase = (params: {
  userId: string;
  userRole: string;
  updates: NotificationPreferenceUpdateInput[];
}) => Promise<NotificationPreference[]>;

export const createUpdateNotificationPreference = ({
  preferenceRepository,
}: UpdateNotificationPreferenceDependencies): UpdateNotificationPreferenceUseCase => {
  return async ({ userId, userRole, updates }): Promise<NotificationPreference[]> => {
    if (!userId) {
      throw new UnauthorizedError('Authentication required');
    }
    if (!Array.isArray(updates) || updates.length === 0) {
      throw new ValidationError('At least one notification preference update is required');
    }

    const allowedRoles = getAllowedRecipientRolesForUser(userRole);
    const allowedCategories = new Set(getCategoriesForUserRoles(allowedRoles));

    for (const item of updates) {
      if (!item.category || !isValidNotificationCategory(item.category)) {
        throw new ValidationError(`Invalid notification category: ${String(item.category)}`);
      }
      if (!allowedCategories.has(item.category)) {
        throw new ForbiddenError(
          `Role "${userRole}" cannot configure category "${item.category}"`,
        );
      }
    }

    const results: NotificationPreference[] = [];
    for (const item of updates) {
      const saved = await preferenceRepository.upsert(userId, item.category, {
        inAppEnabled: item.inAppEnabled,
        emailEnabled: item.emailEnabled,
        realtimeToastEnabled: item.realtimeToastEnabled,
      });
      results.push(saved);
    }

    return results;
  };
};
