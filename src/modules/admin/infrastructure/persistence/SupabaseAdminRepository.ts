import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AdminRepository,
  RecordAdminAuditLogInput,
} from '../../application/ports/AdminRepository.js';
import type {
  AdminAuditLogEntry,
  AdminMarketplaceAnalytics,
  PlatformSettings,
  PlatformSettingsAuditLog,
  PlatformSettingsUpdateInput,
  ShopkeeperSummary,
} from '../../domain/entities/AdminEntities.js';
import { AppError } from '../../../../shared/errors/AppError.js';
import { mapPostgresRpcError } from '../../../../shared/errors/mapRpcError.js';

const mapSettingsRow = (row: any): PlatformSettings => ({
  platformName: row?.platform_name ?? 'Deeda-Mart',
  tagline: row?.tagline ?? 'Multi-Vendor Digital Marketplace',
  supportEmail: row?.support_email ?? 'support@deedamart.com',
  supportPhone: row?.support_phone ?? '+91-8000000000',
  currency: row?.currency ?? 'INR',
  timezone: row?.timezone ?? 'Asia/Kolkata',
  requireShopVerification: row?.require_shop_verification !== false,
  requireProductApproval: Boolean(row?.require_product_approval),
  autoApproveVerifiedShopProducts: row?.auto_approve_verified_shop_products !== false,
  codEnabled: row?.cod_enabled !== false,
  minOrderAmount: Number(row?.min_order_amount ?? 0),
  defaultShippingFee: Number(row?.default_shipping_fee ?? 50),
  freeShippingThreshold: Number(row?.free_shipping_threshold ?? 999),
  defaultReturnWindowDays: Number(row?.default_return_window_days ?? 7),
  orderAutoCancelMinutes: Number(row?.order_auto_cancel_minutes ?? 30),
  gstEnabled: row?.gst_enabled !== false,
  maintenanceMode: Boolean(row?.maintenance_mode),
  maintenanceMessage:
    row?.maintenance_message ??
    'We are performing scheduled maintenance. Please check back shortly.',
  allowNewRegistrations: row?.allow_new_registrations !== false,
  allowSellerOnboarding: row?.allow_seller_onboarding !== false,
  couponsEnabled: row?.coupons_enabled !== false,
  loyaltyEnabled: row?.loyalty_enabled !== false,
  updatedBy: row?.updated_by ?? null,
  updatedAt: row?.updated_at ?? new Date().toISOString(),
});

export const createSupabaseAdminRepository = (supabase: SupabaseClient): AdminRepository => ({
  async getMarketplaceAnalytics(params): Promise<AdminMarketplaceAnalytics> {
    const { data, error } = await supabase.rpc('get_admin_marketplace_analytics', {
      p_date_from: params.dateFrom || null,
      p_date_to: params.dateTo || null,
    });

    if (error) {
      mapPostgresRpcError(error, 'Failed to compute admin marketplace analytics');
    }

    return data as AdminMarketplaceAnalytics;
  },

  async listShopkeepers(params) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const searchQ = params.search?.trim().toLowerCase() || '';

    let usersQuery = supabase
      .from('users')
      .select('id, email, role, status, last_login_at, created_at')
      .eq('role', 'shopkeeper')
      .order('created_at', { ascending: false });

    if (params.status && params.status !== 'all') {
      usersQuery = usersQuery.eq('status', params.status.trim());
    }

    const { data: users, error: uErr } = await usersQuery;
    if (uErr) throw new AppError(`Failed to fetch shopkeepers: ${uErr.message}`, 500);

    const sellerIds = (users || []).map((u: any) => u.id);
    if (sellerIds.length === 0) {
      return { items: [], total: 0, page, limit, totalPages: 1 };
    }

    const [
      { data: profiles },
      { data: shops },
      { data: products },
      { data: sellerOrders },
      { data: balances },
    ] = await Promise.all([
      supabase.from('profiles').select('id, name, phone_number').in('id', sellerIds),
      supabase
        .from('shops')
        .select('id, name, owner_id, category, location, verification_status, is_active, commission_rate_bps')
        .in('owner_id', sellerIds),
      supabase
        .from('products')
        .select('id, owner_id')
        .in('owner_id', sellerIds)
        .eq('is_deleted', false),
      supabase
        .from('seller_orders')
        .select('id, seller_id, status, total_amount')
        .in('seller_id', sellerIds),
      supabase
        .from('seller_balances')
        .select('seller_id, available_balance, pending_balance')
        .in('seller_id', sellerIds),
    ]);

    const profileMap = new Map<string, any>((profiles || []).map((p: any) => [p.id, p]));
    const shopsBySeller = new Map<string, any[]>();
    for (const s of shops || []) {
      const list = shopsBySeller.get(s.owner_id) || [];
      list.push(s);
      shopsBySeller.set(s.owner_id, list);
    }

    const prodCountMap = new Map<string, number>();
    for (const p of products || []) {
      prodCountMap.set(p.owner_id, (prodCountMap.get(p.owner_id) || 0) + 1);
    }

    const orderStatsMap = new Map<string, { count: number; gmv: number }>();
    for (const so of sellerOrders || []) {
      const prev = orderStatsMap.get(so.seller_id) || { count: 0, gmv: 0 };
      prev.count += 1;
      if (!['cancelled', 'rejected'].includes(so.status)) {
        prev.gmv += Number(so.total_amount || 0);
      }
      orderStatsMap.set(so.seller_id, prev);
    }

    const balanceMap = new Map<string, { available: number; pending: number }>();
    for (const b of balances || []) {
      const prev = balanceMap.get(b.seller_id) || { available: 0, pending: 0 };
      prev.available += Number(b.available_balance || 0);
      prev.pending += Number(b.pending_balance || 0);
      balanceMap.set(b.seller_id, prev);
    }

    let items: ShopkeeperSummary[] = (users || []).map((u: any) => {
      const prof = profileMap.get(u.id);
      const ownedShops = shopsBySeller.get(u.id) || [];
      const orderStats = orderStatsMap.get(u.id) || { count: 0, gmv: 0 };
      const bal = balanceMap.get(u.id) || { available: 0, pending: 0 };

      return {
        id: u.id,
        email: u.email,
        name: prof?.name ?? null,
        phoneNumber: prof?.phone_number ?? null,
        status: (u.status || 'active') as 'active' | 'suspended' | 'banned',
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at ?? null,
        shopsCount: ownedShops.length,
        verifiedShopsCount: ownedShops.filter(
          (s: any) => (s.verification_status || 'verified') === 'verified',
        ).length,
        pendingShopsCount: ownedShops.filter((s: any) =>
          ['pending', 'under_review'].includes(s.verification_status || ''),
        ).length,
        productsCount: prodCountMap.get(u.id) || 0,
        ordersCount: orderStats.count,
        totalGmv: Number(orderStats.gmv.toFixed(2)),
        availableBalance: Number(bal.available.toFixed(2)),
        pendingBalance: Number(bal.pending.toFixed(2)),
        shops: ownedShops.map((s: any) => ({
          id: s.id,
          name: s.name,
          category: s.category ?? null,
          location: s.location ?? null,
          verificationStatus: s.verification_status || 'verified',
          isActive: s.is_active !== false,
          commissionRateBps: Number(s.commission_rate_bps ?? 1000),
        })),
      };
    });

    if (searchQ) {
      items = items.filter(
        (sk) =>
          (sk.name || '').toLowerCase().includes(searchQ) ||
          sk.email.toLowerCase().includes(searchQ) ||
          (sk.phoneNumber || '').toLowerCase().includes(searchQ) ||
          sk.shops.some((s) => s.name.toLowerCase().includes(searchQ)),
      );
    }

    const total = items.length;
    const from = (page - 1) * limit;
    return {
      items: items.slice(from, from + limit),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  async getShopkeeperDetail(userId: string): Promise<ShopkeeperSummary | null> {
    const res = await this.listShopkeepers({ page: 1, limit: 1000 });
    return res.items.find((item) => item.id === userId) || null;
  },

  async getPlatformSettings(): Promise<PlatformSettings> {
    const { data, error } = await supabase
      .from('platform_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error) throw new AppError(`Failed to fetch platform settings: ${error.message}`, 500);
    return mapSettingsRow(data);
  },

  async updatePlatformSettings(
    actorId: string,
    patch: PlatformSettingsUpdateInput,
  ): Promise<PlatformSettings> {
    const previous = await this.getPlatformSettings();

    const dbPatch: Record<string, any> = { updated_by: actorId };
    if (patch.platformName !== undefined) dbPatch.platform_name = patch.platformName.trim();
    if (patch.tagline !== undefined) dbPatch.tagline = patch.tagline.trim();
    if (patch.supportEmail !== undefined) dbPatch.support_email = patch.supportEmail.trim();
    if (patch.supportPhone !== undefined) dbPatch.support_phone = patch.supportPhone.trim();
    if (patch.currency !== undefined) dbPatch.currency = patch.currency.trim().toUpperCase();
    if (patch.timezone !== undefined) dbPatch.timezone = patch.timezone.trim();
    if (patch.requireShopVerification !== undefined) {
      dbPatch.require_shop_verification = Boolean(patch.requireShopVerification);
    }
    if (patch.requireProductApproval !== undefined) {
      dbPatch.require_product_approval = Boolean(patch.requireProductApproval);
    }
    if (patch.autoApproveVerifiedShopProducts !== undefined) {
      dbPatch.auto_approve_verified_shop_products = Boolean(patch.autoApproveVerifiedShopProducts);
    }
    if (patch.codEnabled !== undefined) dbPatch.cod_enabled = Boolean(patch.codEnabled);
    if (patch.minOrderAmount !== undefined) dbPatch.min_order_amount = Number(patch.minOrderAmount);
    if (patch.defaultShippingFee !== undefined) {
      dbPatch.default_shipping_fee = Number(patch.defaultShippingFee);
    }
    if (patch.freeShippingThreshold !== undefined) {
      dbPatch.free_shipping_threshold = Number(patch.freeShippingThreshold);
    }
    if (patch.defaultReturnWindowDays !== undefined) {
      dbPatch.default_return_window_days = Number(patch.defaultReturnWindowDays);
    }
    if (patch.orderAutoCancelMinutes !== undefined) {
      dbPatch.order_auto_cancel_minutes = Number(patch.orderAutoCancelMinutes);
    }
    if (patch.gstEnabled !== undefined) dbPatch.gst_enabled = Boolean(patch.gstEnabled);
    if (patch.maintenanceMode !== undefined) {
      dbPatch.maintenance_mode = Boolean(patch.maintenanceMode);
    }
    if (patch.maintenanceMessage !== undefined) {
      dbPatch.maintenance_message = patch.maintenanceMessage.trim();
    }
    if (patch.allowNewRegistrations !== undefined) {
      dbPatch.allow_new_registrations = Boolean(patch.allowNewRegistrations);
    }
    if (patch.allowSellerOnboarding !== undefined) {
      dbPatch.allow_seller_onboarding = Boolean(patch.allowSellerOnboarding);
    }
    if (patch.couponsEnabled !== undefined) {
      dbPatch.coupons_enabled = Boolean(patch.couponsEnabled);
    }
    if (patch.loyaltyEnabled !== undefined) {
      dbPatch.loyalty_enabled = Boolean(patch.loyaltyEnabled);
    }

    const { data, error } = await supabase
      .from('platform_settings')
      .upsert({ id: 1, ...dbPatch }, { onConflict: 'id' })
      .select()
      .single();

    if (error) throw new AppError(`Failed to update platform settings: ${error.message}`, 500);

    const updated = mapSettingsRow(data);
    await supabase.from('platform_settings_audit_logs').insert([
      {
        changed_by: actorId,
        previous_values: previous,
        new_values: updated,
        reason: patch.reason?.trim() || null,
      },
    ]);

    return updated;
  },

  async listPlatformSettingsAuditLogs(limit = 50): Promise<PlatformSettingsAuditLog[]> {
    const { data, error } = await supabase
      .from('platform_settings_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.min(100, Math.max(1, limit)));

    if (error) {
      throw new AppError(`Failed to load platform settings audit logs: ${error.message}`, 500);
    }

    return (data || []).map((row: any) => ({
      id: row.id,
      changedBy: row.changed_by ?? null,
      previousValues: row.previous_values || {},
      newValues: row.new_values || {},
      reason: row.reason ?? null,
      createdAt: row.created_at,
    }));
  },

  async recordAuditLog(entry: RecordAdminAuditLogInput): Promise<void> {
    await supabase.from('admin_audit_logs').insert([
      {
        actor_id: entry.actorId,
        module: entry.module,
        action: entry.action,
        entity_type: entry.entityType,
        entity_id: entry.entityId ?? null,
        previous_state: entry.previousState ?? null,
        new_state: entry.newState ?? null,
        reason: entry.reason ?? null,
        metadata: entry.metadata || {},
      },
    ]);
  },

  async listAuditLogs(params) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 30));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from('admin_audit_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (params.module && params.module !== 'all') query = query.eq('module', params.module);
    if (params.entityType) query = query.eq('entity_type', params.entityType);
    if (params.entityId) query = query.eq('entity_id', params.entityId);

    const { data, error, count } = await query.range(from, to);
    if (error) throw new AppError(`Failed to list admin audit logs: ${error.message}`, 500);

    const total = count || 0;
    const items: AdminAuditLogEntry[] = (data || []).map((row: any) => ({
      id: row.id,
      actorId: row.actor_id ?? null,
      module: row.module,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id ?? null,
      previousState: row.previous_state ?? null,
      newState: row.new_state ?? null,
      reason: row.reason ?? null,
      metadata: row.metadata || {},
      createdAt: row.created_at,
    }));

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },
});
