import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreateInAppNotificationParams,
  FindNotificationsParams,
  NotificationRepository,
} from '../../application/ports/NotificationRepository.js';
import type {
  PaginatedNotificationsDTO,
  UnreadCountDTO,
} from '../../application/dto/NotificationDTO.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import type {
  InAppNotification,
  NotificationCategory,
} from '../../domain/entities/Notification.js';

const mapRowToNotification = (row: any): InAppNotification => ({
  id: row.id,
  userId: row.user_id,
  recipientRole: row.recipient_role,
  category: row.category,
  eventName: row.event_name,
  title: row.title,
  message: row.message,
  priority: row.priority || 'normal',
  actionUrl: row.action_url ?? null,
  entityType: row.entity_type ?? null,
  entityId: row.entity_id ?? null,
  metadata: row.metadata || {},
  isRead: Boolean(row.is_read),
  readAt: row.read_at ?? null,
  idempotencyKey: row.idempotency_key ?? null,
  correlationId: row.correlation_id ?? null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const sanitizeSearchTerm = (term?: string): string | null => {
  if (!term) return null;
  const cleaned = term.trim().replace(/[%_]/g, '');
  return cleaned.length > 0 ? cleaned : null;
};

export const createSupabaseNotificationRepository = (
  supabase: SupabaseClient,
): NotificationRepository => ({
  async create(
    params: CreateInAppNotificationParams,
  ): Promise<{ notification: InAppNotification | null; created: boolean }> {
    const { data, error } = await supabase
      .from('notifications')
      .insert({
        user_id: params.userId,
        recipient_role: params.recipientRole,
        category: params.category,
        event_name: params.eventName,
        title: params.title,
        message: params.message,
        priority: params.priority || 'normal',
        action_url: params.actionUrl ?? null,
        entity_type: params.entityType ?? null,
        entity_id: params.entityId ?? null,
        metadata: params.metadata || {},
        is_read: false,
        idempotency_key: params.idempotencyKey || null,
        correlation_id: params.correlationId || null,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return { notification: null, created: false };
      }
      throw new Error(`Failed to persist notification: ${error.message}`);
    }

    return { notification: mapRowToNotification(data), created: true };
  },

  async findPaginatedByUser(
    params: FindNotificationsParams,
  ): Promise<PaginatedNotificationsDTO> {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 10));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const rolesToQuery = params.role ? [params.role] : params.allowedRoles;

    let req = supabase
      .from('notifications')
      .select('*', { count: 'exact' })
      .eq('user_id', params.userId)
      .in('recipient_role', rolesToQuery)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (params.category) {
      req = req.eq('category', params.category);
    }
    if (typeof params.isRead === 'boolean') {
      req = req.eq('is_read', params.isRead);
    }
    const safeSearch = sanitizeSearchTerm(params.search);
    if (safeSearch) {
      req = req.or(`title.ilike.%${safeSearch}%,message.ilike.%${safeSearch}%`);
    }

    const { data, error, count } = await req;
    if (error) {
      throw new Error(`Failed to fetch notifications: ${error.message}`);
    }

    const total = count ?? 0;
    return {
      notifications: (data || []).map(mapRowToNotification),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async countUnread(
    userId: string,
    allowedRoles: RecipientRole[],
    role?: RecipientRole,
  ): Promise<UnreadCountDTO> {
    const rolesToQuery = role ? [role] : allowedRoles;

    const { data, error } = await supabase
      .from('notifications')
      .select('category')
      .eq('user_id', userId)
      .in('recipient_role', rolesToQuery)
      .eq('is_read', false);

    if (error) {
      throw new Error(`Failed to count unread notifications: ${error.message}`);
    }

    const byCategory: Record<string, number> = {};
    let totalUnread = 0;
    for (const row of data || []) {
      totalUnread += 1;
      const cat = String(row.category || 'orders');
      byCategory[cat] = (byCategory[cat] || 0) + 1;
    }

    return { totalUnread, byCategory };
  },

  async markAsRead(
    id: string,
    userId: string,
    allowedRoles: RecipientRole[],
  ): Promise<InAppNotification | null> {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('notifications')
      .update({
        is_read: true,
        read_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', id)
      .eq('user_id', userId)
      .in('recipient_role', allowedRoles)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to mark notification as read: ${error.message}`);
    }
    return data ? mapRowToNotification(data) : null;
  },

  async markAllAsRead(
    userId: string,
    allowedRoles: RecipientRole[],
    filters?: { role?: RecipientRole; category?: NotificationCategory },
  ): Promise<number> {
    const nowIso = new Date().toISOString();
    const rolesToUpdate = filters?.role ? [filters.role] : allowedRoles;

    let req = supabase
      .from('notifications')
      .update({
        is_read: true,
        read_at: nowIso,
        updated_at: nowIso,
      })
      .eq('user_id', userId)
      .in('recipient_role', rolesToUpdate)
      .eq('is_read', false);

    if (filters?.category) {
      req = req.eq('category', filters.category);
    }

    const { data, error } = await req.select('id');
    if (error) {
      throw new Error(`Failed to mark all notifications as read: ${error.message}`);
    }
    return Array.isArray(data) ? data.length : 0;
  },
});
