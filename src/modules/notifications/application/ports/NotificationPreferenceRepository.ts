import type {
  NotificationCategory,
  NotificationPreference,
} from '../../domain/entities/Notification.js';

export interface NotificationPreferenceRepository {
  findByUserId(userId: string): Promise<NotificationPreference[]>;
  findByUserAndCategory(
    userId: string,
    category: NotificationCategory,
  ): Promise<NotificationPreference | null>;
  upsert(
    userId: string,
    category: NotificationCategory,
    updates: {
      inAppEnabled?: boolean;
      emailEnabled?: boolean;
      realtimeToastEnabled?: boolean;
    },
  ): Promise<NotificationPreference>;
}
