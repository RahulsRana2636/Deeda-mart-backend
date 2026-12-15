import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import type {
  InAppNotification,
  NotificationCategory,
  NotificationPriority,
} from '../../domain/entities/Notification.js';
import type { PaginatedNotificationsDTO, UnreadCountDTO } from '../dto/NotificationDTO.js';

export interface CreateInAppNotificationParams {
  userId: string;
  recipientRole: RecipientRole;
  category: NotificationCategory;
  eventName: string;
  title: string;
  message: string;
  priority?: NotificationPriority;
  actionUrl?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string | null;
  correlationId?: string | null;
}

export interface FindNotificationsParams {
  userId: string;
  allowedRoles: RecipientRole[];
  role?: RecipientRole;
  category?: NotificationCategory;
  isRead?: boolean;
  search?: string;
  page: number;
  limit: number;
}

export interface NotificationRepository {
  create(
    params: CreateInAppNotificationParams,
  ): Promise<{ notification: InAppNotification | null; created: boolean }>;
  findPaginatedByUser(params: FindNotificationsParams): Promise<PaginatedNotificationsDTO>;
  countUnread(
    userId: string,
    allowedRoles: RecipientRole[],
    role?: RecipientRole,
  ): Promise<UnreadCountDTO>;
  markAsRead(
    id: string,
    userId: string,
    allowedRoles: RecipientRole[],
  ): Promise<InAppNotification | null>;
  markAllAsRead(
    userId: string,
    allowedRoles: RecipientRole[],
    filters?: { role?: RecipientRole; category?: NotificationCategory },
  ): Promise<number>;
}
