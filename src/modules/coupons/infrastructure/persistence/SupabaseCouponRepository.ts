import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CouponListFilters,
  CouponRepository,
  CreateCouponRecord,
  UpdateCouponRecord,
} from '../../application/ports/CouponRepository.js';
import type {
  CustomerCouponHistoryItemDTO,
  PaginatedCouponsDTO,
} from '../../application/dto/CouponDTO.js';
import {
  normalizeCouponCode,
  type Coupon,
  type CouponAllowedUserSummary,
  type CouponEvaluationCartItem,
  type CouponRedemption,
} from '../../domain/entities/Coupon.js';
import { DomainError } from '../../../../shared/errors/DomainErrors.js';

function mapCouponRow(row: any, allowedUsers?: CouponAllowedUserSummary[]): Coupon {
  const shopRel = Array.isArray(row.shop) ? row.shop[0] : row.shop;
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description ?? null,
    scope: row.scope,
    shopId: row.shop_id ?? null,
    shopName: shopRel?.name ?? row.shop_name ?? null,
    fundedBy: row.funded_by,
    discountType: row.discount_type,
    discountValue: Number(row.discount_value || 0),
    minOrderValue: Number(row.min_order_value || 0),
    maxDiscountAmount:
      row.max_discount_amount !== null && row.max_discount_amount !== undefined
        ? Number(row.max_discount_amount)
        : null,
    startsAt: row.starts_at,
    expiresAt: row.expires_at ?? null,
    usageLimitTotal:
      row.usage_limit_total !== null && row.usage_limit_total !== undefined
        ? Number(row.usage_limit_total)
        : null,
    usageLimitPerUser:
      row.usage_limit_per_user !== null && row.usage_limit_per_user !== undefined
        ? Number(row.usage_limit_per_user)
        : null,
    usageCount: Number(row.usage_count || 0),
    firstOrderOnly: Boolean(row.first_order_only),
    isUserSpecific: Boolean(row.is_user_specific),
    isActive: Boolean(row.is_active),
    isPublic: Boolean(row.is_public),
    createdBy: row.created_by ?? null,
    createdByRole: row.created_by_role || 'admin',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(allowedUsers ? { allowedUsers } : {}),
  };
}

export const createSupabaseCouponRepository = (
  supabase: SupabaseClient,
): CouponRepository => {
  const fetchAllowedUsersForCoupon = async (
    couponId: string,
  ): Promise<CouponAllowedUserSummary[]> => {
    const { data, error } = await supabase
      .from('coupon_allowed_users')
      .select('user_id')
      .eq('coupon_id', couponId);

    if (error || !data || data.length === 0) {
      return [];
    }

    const userIds = data.map((r: any) => r.user_id).filter(Boolean);
    const [{ data: usersData }, { data: profilesData }] = await Promise.all([
      supabase.from('users').select('id, email').in('id', userIds),
      supabase.from('profiles').select('id, name').in('id', userIds),
    ]);

    const emailMap = new Map<string, string>();
    for (const u of usersData || []) {
      emailMap.set(u.id, u.email);
    }

    const nameMap = new Map<string, string | null>();
    for (const p of profilesData || []) {
      nameMap.set(p.id, p.name ?? null);
    }

    return userIds.map((uid) => ({
      userId: uid,
      email: emailMap.get(uid) || '',
      name: nameMap.get(uid) ?? null,
    }));
  };

  const replaceAllowedUsers = async (couponId: string, userIds: string[]): Promise<void> => {
    const { error: delErr } = await supabase
      .from('coupon_allowed_users')
      .delete()
      .eq('coupon_id', couponId);

    if (delErr) {
      throw new DomainError(`Failed to update allowed users: ${delErr.message}`);
    }

    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    const { error: insErr } = await supabase
      .from('coupon_allowed_users')
      .insert(uniqueIds.map((uid) => ({ coupon_id: couponId, user_id: uid })));

    if (insErr) {
      throw new DomainError(`Failed to insert allowed users: ${insErr.message}`);
    }
  };

  return {
    async create(record: CreateCouponRecord): Promise<Coupon> {
      const { data, error } = await supabase
        .from('coupons')
        .insert({
          code: normalizeCouponCode(record.code),
          title: record.title,
          description: record.description,
          scope: record.scope,
          shop_id: record.shopId,
          funded_by: record.fundedBy,
          discount_type: record.discountType,
          discount_value: record.discountValue,
          min_order_value: record.minOrderValue,
          max_discount_amount: record.maxDiscountAmount,
          starts_at: record.startsAt,
          expires_at: record.expiresAt,
          usage_limit_total: record.usageLimitTotal,
          usage_limit_per_user: record.usageLimitPerUser,
          first_order_only: record.firstOrderOnly,
          is_user_specific: record.isUserSpecific,
          is_active: record.isActive,
          is_public: record.isPublic,
          created_by: record.createdBy,
          created_by_role: record.createdByRole,
        })
        .select('*, shop:shops(id, name)')
        .single();

      if (error) {
        throw new DomainError(`Failed to create coupon: ${error.message}`);
      }

      if (record.isUserSpecific && record.allowedUserIds.length > 0) {
        await replaceAllowedUsers(data.id, record.allowedUserIds);
      }

      const allowedUsers = record.isUserSpecific
        ? await fetchAllowedUsersForCoupon(data.id)
        : [];
      return mapCouponRow(data, allowedUsers);
    },

    async update(couponId: string, patch: UpdateCouponRecord): Promise<Coupon> {
      const payload: Record<string, unknown> = {};
      if (patch.title !== undefined) payload.title = patch.title;
      if (patch.description !== undefined) payload.description = patch.description;
      if (patch.discountType !== undefined) payload.discount_type = patch.discountType;
      if (patch.discountValue !== undefined) payload.discount_value = patch.discountValue;
      if (patch.minOrderValue !== undefined) payload.min_order_value = patch.minOrderValue;
      if (patch.maxDiscountAmount !== undefined) payload.max_discount_amount = patch.maxDiscountAmount;
      if (patch.startsAt !== undefined) payload.starts_at = patch.startsAt;
      if (patch.expiresAt !== undefined) payload.expires_at = patch.expiresAt;
      if (patch.usageLimitTotal !== undefined) payload.usage_limit_total = patch.usageLimitTotal;
      if (patch.usageLimitPerUser !== undefined) payload.usage_limit_per_user = patch.usageLimitPerUser;
      if (patch.firstOrderOnly !== undefined) payload.first_order_only = patch.firstOrderOnly;
      if (patch.isUserSpecific !== undefined) payload.is_user_specific = patch.isUserSpecific;
      if (patch.isActive !== undefined) payload.is_active = patch.isActive;
      if (patch.isPublic !== undefined) payload.is_public = patch.isPublic;

      let row: any;
      if (Object.keys(payload).length > 0) {
        const { data, error } = await supabase
          .from('coupons')
          .update(payload)
          .eq('id', couponId)
          .select('*, shop:shops(id, name)')
          .single();

        if (error) {
          throw new DomainError(`Failed to update coupon: ${error.message}`);
        }
        row = data;
      } else {
        const { data, error } = await supabase
          .from('coupons')
          .select('*, shop:shops(id, name)')
          .eq('id', couponId)
          .single();
        if (error) {
          throw new DomainError(`Failed to reload coupon: ${error.message}`);
        }
        row = data;
      }

      if (patch.allowedUserIds !== undefined) {
        await replaceAllowedUsers(couponId, patch.allowedUserIds);
      }

      const allowedUsers = row.is_user_specific
        ? await fetchAllowedUsersForCoupon(couponId)
        : [];
      return mapCouponRow(row, allowedUsers);
    },

    async delete(couponId: string): Promise<void> {
      const { error } = await supabase.from('coupons').delete().eq('id', couponId);
      if (error) {
        throw new DomainError(`Failed to delete coupon: ${error.message}`);
      }
    },

    async findById(couponId: string): Promise<Coupon | null> {
      const { data, error } = await supabase
        .from('coupons')
        .select('*, shop:shops(id, name)')
        .eq('id', couponId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to find coupon: ${error.message}`);
      }
      if (!data) return null;

      const allowedUsers = data.is_user_specific
        ? await fetchAllowedUsersForCoupon(data.id)
        : [];
      return mapCouponRow(data, allowedUsers);
    },

    async findByCode(code: string): Promise<Coupon | null> {
      const { data, error } = await supabase
        .from('coupons')
        .select('*, shop:shops(id, name)')
        .eq('code', normalizeCouponCode(code))
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to find coupon by code: ${error.message}`);
      }
      if (!data) return null;

      return mapCouponRow(data);
    },

    async list(filters: CouponListFilters): Promise<PaginatedCouponsDTO> {
      const nowIso = new Date().toISOString();
      const offset = (filters.page - 1) * filters.limit;

      let summaryQuery = supabase
        .from('coupons')
        .select('id, is_active, starts_at, expires_at, usage_count');

      if (filters.shopIds && filters.shopIds.length > 0) {
        summaryQuery = summaryQuery.in('shop_id', filters.shopIds);
      }
      if (filters.shopId) {
        summaryQuery = summaryQuery.eq('shop_id', filters.shopId);
      }
      if (filters.scope && filters.scope !== 'all') {
        summaryQuery = summaryQuery.eq('scope', filters.scope);
      }

      let req = supabase
        .from('coupons')
        .select('*, shop:shops(id, name)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + filters.limit - 1);

      if (filters.shopIds && filters.shopIds.length > 0) {
        req = req.in('shop_id', filters.shopIds);
      }
      if (filters.shopId) {
        req = req.eq('shop_id', filters.shopId);
      }
      if (filters.scope && filters.scope !== 'all') {
        req = req.eq('scope', filters.scope);
      }
      if (filters.search) {
        const clean = filters.search.replace(/[%_(),]/g, '');
        if (clean) {
          req = req.or(`code.ilike.%${clean}%,title.ilike.%${clean}%`);
        }
      }
      if (filters.status === 'active') {
        req = req
          .eq('is_active', true)
          .lte('starts_at', nowIso)
          .or(`expires_at.is.null,expires_at.gte.${nowIso}`);
      } else if (filters.status === 'inactive') {
        req = req.eq('is_active', false);
      } else if (filters.status === 'expired') {
        req = req.not('expires_at', 'is', null).lt('expires_at', nowIso);
      } else if (filters.status === 'scheduled') {
        req = req.eq('is_active', true).gt('starts_at', nowIso);
      }

      const [{ data, error, count }, { data: summaryRows }] = await Promise.all([
        req,
        summaryQuery,
      ]);

      if (error) {
        throw new DomainError(`Failed to list coupons: ${error.message}`);
      }

      const nowMs = Date.now();
      let activeCoupons = 0;
      let totalRedemptions = 0;
      let expiredCoupons = 0;

      for (const s of summaryRows || []) {
        totalRedemptions += Number(s.usage_count || 0);
        const expMs = s.expires_at ? Date.parse(s.expires_at) : null;
        const startMs = Date.parse(s.starts_at);
        if (expMs !== null && expMs < nowMs) {
          expiredCoupons += 1;
        } else if (s.is_active && startMs <= nowMs) {
          activeCoupons += 1;
        }
      }

      const total = count || 0;
      return {
        coupons: (data || []).map((row: any) => mapCouponRow(row)),
        total,
        page: filters.page,
        limit: filters.limit,
        totalPages: Math.max(1, Math.ceil(total / filters.limit)),
        summary: {
          totalCoupons: (summaryRows || []).length,
          activeCoupons,
          totalRedemptions,
          expiredCoupons,
        },
      };
    },

    async listRedemptionsByCouponId(
      couponId: string,
      limit = 50,
    ): Promise<{ redemptions: CouponRedemption[]; totalDiscountGiven: number }> {
      const { data, error } = await supabase
        .from('coupon_redemptions')
        .select('*, order:orders(order_number)')
        .eq('coupon_id', couponId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        throw new DomainError(`Failed to list coupon redemptions: ${error.message}`);
      }

      const rows = data || [];
      const userIds = Array.from(new Set(rows.map((r: any) => r.user_id).filter(Boolean)));
      const emailMap = new Map<string, string>();
      const nameMap = new Map<string, string | null>();

      if (userIds.length > 0) {
        const [{ data: usersData }, { data: profilesData }] = await Promise.all([
          supabase.from('users').select('id, email').in('id', userIds),
          supabase.from('profiles').select('id, name').in('id', userIds),
        ]);
        for (const u of usersData || []) emailMap.set(u.id, u.email);
        for (const p of profilesData || []) nameMap.set(p.id, p.name ?? null);
      }

      let totalDiscountGiven = 0;
      const redemptions: CouponRedemption[] = rows.map((r: any) => {
        const orderRel = Array.isArray(r.order) ? r.order[0] : r.order;
        const discountAmt = Number(r.discount_amount || 0);
        if (r.status === 'redeemed' || r.status === 'reserved') {
          totalDiscountGiven += discountAmt;
        }
        return {
          id: r.id,
          couponId: r.coupon_id,
          orderId: r.order_id,
          orderNumber: orderRel?.order_number ?? null,
          userId: r.user_id,
          userEmail: emailMap.get(r.user_id) ?? null,
          userName: nameMap.get(r.user_id) ?? null,
          couponCodeSnapshot: r.coupon_code_snapshot,
          scopeSnapshot: r.scope_snapshot,
          fundedBySnapshot: r.funded_by_snapshot,
          shopIdSnapshot: r.shop_id_snapshot ?? null,
          discountTypeSnapshot: r.discount_type_snapshot,
          discountValueSnapshot: Number(r.discount_value_snapshot || 0),
          eligibleSubtotalAmount: Number(r.eligible_subtotal_amount || 0),
          discountAmount: discountAmt,
          status: r.status,
          reservedAt: r.reserved_at,
          redeemedAt: r.redeemed_at ?? null,
          releasedAt: r.released_at ?? null,
          releaseReason: r.release_reason ?? null,
          createdAt: r.created_at,
        };
      });

      return { redemptions, totalDiscountGiven };
    },

    async findCandidateCouponsForUser(userId: string, shopIds: string[]): Promise<Coupon[]> {
      const nowIso = new Date().toISOString();

      const [{ data: allowedRows }, { data: publicRows, error: pubErr }] = await Promise.all([
        supabase.from('coupon_allowed_users').select('coupon_id').eq('user_id', userId),
        supabase
          .from('coupons')
          .select('*, shop:shops(id, name)')
          .eq('is_active', true)
          .eq('is_public', true)
          .lte('starts_at', nowIso)
          .or(`expires_at.is.null,expires_at.gte.${nowIso}`),
      ]);

      if (pubErr) {
        throw new DomainError(`Failed to fetch public coupons: ${pubErr.message}`);
      }

      const assignedIds = Array.from(
        new Set((allowedRows || []).map((r: any) => r.coupon_id).filter(Boolean)),
      );

      let privateRows: any[] = [];
      if (assignedIds.length > 0) {
        const { data: pRows } = await supabase
          .from('coupons')
          .select('*, shop:shops(id, name)')
          .in('id', assignedIds)
          .eq('is_active', true)
          .lte('starts_at', nowIso)
          .or(`expires_at.is.null,expires_at.gte.${nowIso}`);
        privateRows = pRows || [];
      }

      const dedup = new Map<string, Coupon>();
      for (const row of [...(publicRows || []), ...privateRows]) {
        const mapped = mapCouponRow(row);
        // If cart has shops, filter shop coupons not matching cart unless cart is empty
        if (
          shopIds.length > 0 &&
          mapped.scope === 'shop' &&
          mapped.shopId &&
          !shopIds.includes(mapped.shopId)
        ) {
          continue;
        }
        dedup.set(mapped.id, mapped);
      }

      return Array.from(dedup.values());
    },

    async findExpiredCouponsForUser(userId: string): Promise<Coupon[]> {
      const nowIso = new Date().toISOString();

      const [{ data: allowedRows }, { data: redRows }, { data: publicExpired, error: pubErr }] =
        await Promise.all([
          supabase.from('coupon_allowed_users').select('coupon_id').eq('user_id', userId),
          supabase.from('coupon_redemptions').select('coupon_id').eq('user_id', userId),
          supabase
            .from('coupons')
            .select('*, shop:shops(id, name)')
            .eq('is_public', true)
            .not('expires_at', 'is', null)
            .lt('expires_at', nowIso)
            .order('expires_at', { ascending: false })
            .limit(50),
        ]);

      if (pubErr) {
        throw new DomainError(`Failed to fetch expired coupons: ${pubErr.message}`);
      }

      const personalIds = Array.from(
        new Set(
          [...(allowedRows || []), ...(redRows || [])]
            .map((r: any) => r.coupon_id)
            .filter(Boolean),
        ),
      );

      let personalExpired: any[] = [];
      if (personalIds.length > 0) {
        const { data: pRows } = await supabase
          .from('coupons')
          .select('*, shop:shops(id, name)')
          .in('id', personalIds)
          .not('expires_at', 'is', null)
          .lt('expires_at', nowIso)
          .order('expires_at', { ascending: false });
        personalExpired = pRows || [];
      }

      const dedup = new Map<string, Coupon>();
      for (const row of [...(personalExpired || []), ...(publicExpired || [])]) {
        const mapped = mapCouponRow(row);
        dedup.set(mapped.id, mapped);
      }
      return Array.from(dedup.values());
    },

    async listUserCouponRedemptions(userId: string): Promise<CustomerCouponHistoryItemDTO[]> {
      const { data, error } = await supabase
        .from('coupon_redemptions')
        .select('*, order:orders(order_number), coupon:coupons(title)')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) {
        throw new DomainError(`Failed to fetch your coupon usage history: ${error.message}`);
      }

      const rows = data || [];
      const shopIds = Array.from(
        new Set(rows.map((r: any) => r.shop_id_snapshot).filter(Boolean)),
      );
      const shopMap = new Map<string, string>();
      if (shopIds.length > 0) {
        const { data: shopsData } = await supabase
          .from('shops')
          .select('id, name')
          .in('id', shopIds);
        for (const s of shopsData || []) {
          shopMap.set(s.id, s.name);
        }
      }

      return rows.map((r: any) => {
        const orderRel = Array.isArray(r.order) ? r.order[0] : r.order;
        const couponRel = Array.isArray(r.coupon) ? r.coupon[0] : r.coupon;
        return {
          redemptionId: r.id,
          couponId: r.coupon_id,
          orderId: r.order_id,
          orderNumber: orderRel?.order_number ?? null,
          code: r.coupon_code_snapshot,
          title: couponRel?.title ?? null,
          scope: r.scope_snapshot,
          fundedBy: r.funded_by_snapshot,
          shopId: r.shop_id_snapshot ?? null,
          shopName: r.shop_id_snapshot ? (shopMap.get(r.shop_id_snapshot) ?? null) : null,
          discountType: r.discount_type_snapshot,
          discountValue: Number(r.discount_value_snapshot || 0),
          eligibleSubtotalAmount: Number(r.eligible_subtotal_amount || 0),
          discountAmount: Number(r.discount_amount || 0),
          status: r.status,
          reservedAt: r.reserved_at,
          redeemedAt: r.redeemed_at ?? null,
          releasedAt: r.released_at ?? null,
          releaseReason: r.release_reason ?? null,
        };
      });
    },

    async getUserEvaluationSignals(
      userId: string,
      couponIds: string[],
    ): Promise<{
      hasPriorActiveOrder: boolean;
      redemptionCountsByCoupon: Record<string, number>;
      allowedCouponIds: Set<string>;
    }> {
      const [{ data: priorOrders }, { data: redemptions }, { data: allowed }] =
        await Promise.all([
          supabase
            .from('orders')
            .select('id')
            .eq('user_id', userId)
            .not('status', 'in', '("payment_failed","cancelled")')
            .limit(1),
          couponIds.length > 0
            ? supabase
                .from('coupon_redemptions')
                .select('coupon_id')
                .eq('user_id', userId)
                .in('coupon_id', couponIds)
                .in('status', ['reserved', 'redeemed'])
            : Promise.resolve({ data: [] as any[] }),
          couponIds.length > 0
            ? supabase
                .from('coupon_allowed_users')
                .select('coupon_id')
                .eq('user_id', userId)
                .in('coupon_id', couponIds)
            : Promise.resolve({ data: [] as any[] }),
        ]);

      const redemptionCountsByCoupon: Record<string, number> = {};
      for (const row of redemptions || []) {
        redemptionCountsByCoupon[row.coupon_id] =
          (redemptionCountsByCoupon[row.coupon_id] || 0) + 1;
      }

      const allowedCouponIds = new Set<string>(
        (allowed || []).map((r: any) => r.coupon_id).filter(Boolean),
      );

      return {
        hasPriorActiveOrder: Boolean(priorOrders && priorOrders.length > 0),
        redemptionCountsByCoupon,
        allowedCouponIds,
      };
    },

    async getCartItemsForCouponEvaluation(
      userId: string,
    ): Promise<CouponEvaluationCartItem[]> {
      const { data: cart, error: cartErr } = await supabase
        .from('carts')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();

      if (cartErr) {
        throw new DomainError(`Failed to read cart for coupon evaluation: ${cartErr.message}`);
      }
      if (!cart) return [];

      const { data: items, error: itemsErr } = await supabase
        .from('cart_items')
        .select(
          `
          product_id,
          quantity,
          product:products (
            id,
            shop_id,
            price,
            discount_price,
            is_deleted,
            shop:shops (id, name)
          )
        `,
        )
        .eq('cart_id', cart.id);

      if (itemsErr) {
        throw new DomainError(`Failed to read cart items: ${itemsErr.message}`);
      }

      const out: CouponEvaluationCartItem[] = [];
      for (const row of items || []) {
        const prod = Array.isArray((row as any).product)
          ? (row as any).product[0]
          : (row as any).product;
        if (!prod || prod.is_deleted || !prod.shop_id) continue;
        const shopRel = Array.isArray(prod.shop) ? prod.shop[0] : prod.shop;
        out.push({
          productId: prod.id,
          shopId: prod.shop_id,
          shopName: shopRel?.name ?? null,
          unitPrice: Number(prod.price || 0),
          discountPrice:
            prod.discount_price !== null && prod.discount_price !== undefined
              ? Number(prod.discount_price)
              : null,
          quantity: Number(row.quantity || 0),
        });
      }
      return out;
    },

    async resolveUserIdsByIdentifiers(params: {
      userIds?: string[];
      emails?: string[];
    }): Promise<CouponAllowedUserSummary[]> {
      const userMap = new Map<string, { id: string; email: string }>();

      if (params.userIds && params.userIds.length > 0) {
        const { data } = await supabase
          .from('users')
          .select('id, email')
          .in('id', params.userIds);
        for (const u of data || []) userMap.set(u.id, u);
      }

      if (params.emails && params.emails.length > 0) {
        const { data } = await supabase
          .from('users')
          .select('id, email')
          .in('email', params.emails);
        for (const u of data || []) userMap.set(u.id, u);
      }

      const ids = Array.from(userMap.keys());
      if (ids.length === 0) return [];

      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, name')
        .in('id', ids);

      const nameMap = new Map<string, string | null>();
      for (const p of profiles || []) nameMap.set(p.id, p.name ?? null);

      return ids.map((id) => ({
        userId: id,
        email: userMap.get(id)!.email,
        name: nameMap.get(id) ?? null,
      }));
    },

    async getOwnedShopIds(ownerId: string): Promise<string[]> {
      const { data, error } = await supabase
        .from('shops')
        .select('id')
        .eq('owner_id', ownerId);

      if (error) {
        throw new DomainError(`Failed to load owned shops: ${error.message}`);
      }
      return (data || []).map((s: any) => s.id);
    },

    async getShopById(
      shopId: string,
    ): Promise<{ id: string; name: string; ownerId: string; isActive: boolean } | null> {
      const { data, error } = await supabase
        .from('shops')
        .select('id, name, owner_id, is_active')
        .eq('id', shopId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to load shop: ${error.message}`);
      }
      if (!data) return null;
      return {
        id: data.id,
        name: data.name,
        ownerId: data.owner_id,
        isActive: data.is_active !== false,
      };
    },
  };
};
