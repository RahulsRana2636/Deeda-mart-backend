import type { NotificationPreferenceRepository } from '../ports/NotificationPreferenceRepository.js';
import type { NotificationPreferenceItemDTO } from '../dto/NotificationDTO.js';
import {
  getAllowedRecipientRolesForUser,
  getCategoriesForRole,
  getCategoriesForUserRoles,
  type NotificationCategory,
} from '../../domain/entities/Notification.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import { ForbiddenError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetNotificationPreferencesDependencies {
  preferenceRepository: NotificationPreferenceRepository;
}

const CATEGORY_METADATA: Record<
  NotificationCategory,
  { label: string; description: string }
> = {
  orders: {
    label: 'Order Updates',
    description: 'Order confirmations, seller acceptance, shipping, delivery, and cancellations.',
  },
  payments: {
    label: 'Payments & Settlements',
    description: 'Payment confirmations, failed checkouts, gateway alerts, and seller settlements.',
  },
  refunds: {
    label: 'Refunds',
    description: 'Refund initiations, completions, and refund reconciliation notices.',
  },
  returns: {
    label: 'Returns',
    description: 'Return requests and approval or rejection decisions.',
  },
  inventory: {
    label: 'Inventory & Low Stock',
    description: 'Low-stock alerts when product quantities fall below threshold.',
  },
  shops: {
    label: 'Shop & Verification',
    description: 'New shop registrations and store verification status updates.',
  },
  disputes: {
    label: 'Order Disputes',
    description: 'Escalated order disputes requiring administrative review.',
  },
  platform: {
    label: 'Platform Alerts',
    description: 'System-wide operational notices and critical platform alerts.',
  },
  account: {
    label: 'Account & Security',
    description: 'Welcome messages and account security notices.',
  },
  alerts: {
    label: 'Wishlist & Product Alerts',
    description: 'Back-in-stock alerts and price drop notifications for tracked products.',
  },
  support: {
    label: 'Customer Support',
    description: 'Support ticket confirmations, replies, escalations, and resolutions.',
  },
};

export type GetNotificationPreferencesUseCase = (params: {
  userId: string;
  userRole: string;
  role?: RecipientRole;
}) => Promise<NotificationPreferenceItemDTO[]>;

export const createGetNotificationPreferences = ({
  preferenceRepository,
}: GetNotificationPreferencesDependencies): GetNotificationPreferencesUseCase => {
  return async ({ userId, userRole, role }): Promise<NotificationPreferenceItemDTO[]> => {
    if (!userId) {
      throw new UnauthorizedError('Authentication required');
    }

    const allowedRoles = getAllowedRecipientRolesForUser(userRole);
    if (role && !allowedRoles.includes(role)) {
      throw new ForbiddenError(
        `Role "${userRole}" is not authorized to access "${role}" preferences`,
      );
    }

    const categories = role
      ? getCategoriesForRole(role)
      : getCategoriesForUserRoles(allowedRoles);

    const existing = await preferenceRepository.findByUserId(userId);
    const byCategory = new Map(existing.map((item) => [item.category, item]));

    return categories.map((category) => {
      const saved = byCategory.get(category);
      const meta = CATEGORY_METADATA[category];
      return {
        id: saved?.id,
        userId,
        category,
        inAppEnabled: saved?.inAppEnabled ?? true,
        emailEnabled: saved?.emailEnabled ?? true,
        realtimeToastEnabled: saved?.realtimeToastEnabled ?? true,
        createdAt: saved?.createdAt,
        updatedAt: saved?.updatedAt,
        label: meta.label,
        description: meta.description,
      };
    });
  };
};
