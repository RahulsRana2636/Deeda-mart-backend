import type { RecipientRole } from '../../domain/entities/EmailJob.js';

export const REALTIME_EVENTS = {
  NOTIFICATION_NEW: 'notification:new',
  NOTIFICATION_READ: 'notification:read',
  NOTIFICATION_ALL_READ: 'notification:all_read',
  UNREAD_COUNT: 'notification:unread_count',
} as const;

export interface RealtimeNotifierPort {
  emitToUser(userId: string, event: string, payload: unknown): boolean;
  emitToRole(role: RecipientRole, event: string, payload: unknown): boolean;
}
