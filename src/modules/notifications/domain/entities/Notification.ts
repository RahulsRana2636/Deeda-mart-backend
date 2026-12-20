import type { RecipientRole } from './EmailJob.js';

export type NotificationCategory =
  | 'orders'
  | 'payments'
  | 'refunds'
  | 'returns'
  | 'inventory'
  | 'shops'
  | 'disputes'
  | 'platform'
  | 'account'
  | 'alerts'
  | 'support';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'critical';

export type OutboxJobStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'dead_letter';

export interface InAppNotification {
  id: string;
  userId: string;
  recipientRole: RecipientRole;
  category: NotificationCategory;
  eventName: string;
  title: string;
  message: string;
  priority: NotificationPriority;
  actionUrl: string | null;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  isRead: boolean;
  readAt: string | null;
  idempotencyKey: string | null;
  correlationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationPreference {
  id?: string;
  userId: string;
  category: NotificationCategory;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  realtimeToastEnabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface NotificationOutboxJob {
  id: string;
  eventName: string;
  payload: Record<string, unknown>;
  status: OutboxJobStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string;
  lastError: string | null;
  idempotencyKey: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const ALL_NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = [
  'orders',
  'payments',
  'refunds',
  'returns',
  'inventory',
  'shops',
  'disputes',
  'platform',
  'account',
  'alerts',
  'support',
] as const;

const ROLE_ALLOWED_SCOPES: Record<string, RecipientRole[]> = {
  user: ['customer'],
  customer: ['customer'],
  wholesaler: ['wholesaler', 'customer'],
  shopkeeper: ['shopkeeper', 'customer'],
  admin: ['admin', 'shopkeeper', 'customer'],
};

const ROLE_CATEGORIES: Record<RecipientRole, NotificationCategory[]> = {
  customer: ['orders', 'payments', 'refunds', 'returns', 'alerts', 'platform', 'account', 'support'],
  shopkeeper: ['orders', 'returns', 'payments', 'inventory', 'shops', 'platform', 'account'],
  wholesaler: ['orders', 'payments', 'platform', 'account'],
  admin: ['shops', 'payments', 'disputes', 'returns', 'refunds', 'platform', 'account', 'support'],
};

/**
 * Maps database user role strings (e.g. 'user') into canonical notification RecipientRole.
 */
export const normalizeUserToRecipientRole = (userRole?: string): RecipientRole => {
  const normalized = (userRole || '').trim().toLowerCase();
  if (normalized === 'shopkeeper') return 'shopkeeper';
  if (normalized === 'wholesaler') return 'wholesaler';
  if (normalized === 'admin') return 'admin';
  return 'customer';
};

/**
 * Returns the list of notification recipient_role scopes an authenticated user may access.
 */
export const getAllowedRecipientRolesForUser = (userRole?: string): RecipientRole[] => {
  const normalized = (userRole || '').trim().toLowerCase();
  return ROLE_ALLOWED_SCOPES[normalized] ?? ['customer'];
};

/**
 * Returns valid notification categories for a given recipient role, or the union across allowed roles.
 */
export const getCategoriesForRole = (role: RecipientRole): NotificationCategory[] => {
  return [...ROLE_CATEGORIES[role]];
};

export const getCategoriesForUserRoles = (
  roles: RecipientRole[],
): NotificationCategory[] => {
  const seen = new Set<NotificationCategory>();
  for (const role of roles) {
    for (const cat of ROLE_CATEGORIES[role] || []) {
      seen.add(cat);
    }
  }
  return Array.from(seen);
};

export const isValidNotificationCategory = (
  value: string,
): value is NotificationCategory => {
  return (ALL_NOTIFICATION_CATEGORIES as readonly string[]).includes(value);
};
