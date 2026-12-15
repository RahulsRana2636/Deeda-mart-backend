import type { SupabaseClient } from '@supabase/supabase-js';
import type { NotificationPreferenceRepository } from '../../application/ports/NotificationPreferenceRepository.js';
import type {
  NotificationCategory,
  NotificationPreference,
} from '../../domain/entities/Notification.js';

const mapRowToPreference = (row: any): NotificationPreference => ({
  id: row.id,
  userId: row.user_id,
  category: row.category,
  inAppEnabled: Boolean(row.in_app_enabled),
  emailEnabled: Boolean(row.email_enabled),
  realtimeToastEnabled: Boolean(row.realtime_toast_enabled),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const createSupabaseNotificationPreferenceRepository = (
  supabase: SupabaseClient,
): NotificationPreferenceRepository => ({
  async findByUserId(userId: string): Promise<NotificationPreference[]> {
    const { data, error } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('user_id', userId);

    if (error) {
      throw new Error(`Failed to fetch notification preferences: ${error.message}`);
    }
    return (data || []).map(mapRowToPreference);
  },

  async findByUserAndCategory(
    userId: string,
    category: NotificationCategory,
  ): Promise<NotificationPreference | null> {
    const { data, error } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('user_id', userId)
      .eq('category', category)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to fetch notification preference: ${error.message}`);
    }
    return data ? mapRowToPreference(data) : null;
  },

  async upsert(
    userId: string,
    category: NotificationCategory,
    updates: {
      inAppEnabled?: boolean;
      emailEnabled?: boolean;
      realtimeToastEnabled?: boolean;
    },
  ): Promise<NotificationPreference> {
    const existing = await this.findByUserAndCategory(userId, category);
    const nowIso = new Date().toISOString();

    const payload = {
      user_id: userId,
      category,
      in_app_enabled: updates.inAppEnabled ?? existing?.inAppEnabled ?? true,
      email_enabled: updates.emailEnabled ?? existing?.emailEnabled ?? true,
      realtime_toast_enabled:
        updates.realtimeToastEnabled ?? existing?.realtimeToastEnabled ?? true,
      updated_at: nowIso,
    };

    const { data, error } = await supabase
      .from('notification_preferences')
      .upsert(payload, { onConflict: 'user_id,category' })
      .select('*')
      .single();

    if (error) {
      throw new Error(`Failed to save notification preference: ${error.message}`);
    }

    return mapRowToPreference(data);
  },
});
