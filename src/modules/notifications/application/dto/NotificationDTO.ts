import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import type {
  InAppNotification,
  NotificationCategory,
  NotificationPreference,
  NotificationPriority,
} from '../../domain/entities/Notification.js';

export interface SendNotificationEmailPayload {
  recipientEmail: string | null | undefined;
  templateName: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  forceEmail?: boolean;
  subjectOverride?: string;
  htmlOverride?: string;
  textOverride?: string;
}

export interface SendNotificationInput {
  userId?: string | null;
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
  idempotencyKey?: string;
  correlationId?: string;
  skipInApp?: boolean;
  email?: SendNotificationEmailPayload;
}

export interface SendNotificationResult {
  notification: InAppNotification | null;
  inAppStatus: 'persisted' | 'skipped_duplicate' | 'skipped_preference' | 'skipped_no_user' | 'failed';
  realtimeDelivered: boolean;
  emailStatus?: string;
}

export interface GetNotificationsQuery {
  userId: string;
  userRole: string;
  role?: RecipientRole;
  category?: NotificationCategory;
  isRead?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedNotificationsDTO {
  notifications: InAppNotification[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface UnreadCountDTO {
  totalUnread: number;
  byCategory: Record<string, number>;
}

export interface NotificationPreferenceUpdateInput {
  category: NotificationCategory;
  inAppEnabled?: boolean;
  emailEnabled?: boolean;
  realtimeToastEnabled?: boolean;
}

export interface NotificationPreferenceItemDTO extends NotificationPreference {
  label: string;
  description: string;
}

export interface PublishPlatformAlertInput {
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  targetRoles?: RecipientRole[];
  sendInApp?: boolean;
  sendEmail?: boolean;
  metadata?: Record<string, unknown>;
}
