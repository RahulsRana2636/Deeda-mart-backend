import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  NotificationDataResolverPort,
  ResolvedOrderContext,
  ResolvedSellerOrderSummary,
  ResolvedUserContact,
} from '../../application/ports/NotificationDataResolverPort.js';

const formatAddressSnapshot = (snapshot: any): string => {
  if (!snapshot || typeof snapshot !== 'object') return 'On file';
  const parts = [
    snapshot.recipientName,
    snapshot.houseBuilding,
    snapshot.street,
    snapshot.locality,
    snapshot.city,
    snapshot.state,
    snapshot.postalCode,
  ].filter(Boolean);
  return parts.join(', ') || 'On file';
};

export const createSupabaseNotificationDataResolver = (
  supabase: SupabaseClient,
  configuredAdminEmails: string[],
): NotificationDataResolverPort => {
  const getUserContactsByIds = async (
    userIds: string[],
  ): Promise<Map<string, ResolvedUserContact>> => {
    const map = new Map<string, ResolvedUserContact>();
    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    if (uniqueIds.length === 0) return map;

    const [{ data: users }, { data: profiles }] = await Promise.all([
      supabase.from('users').select('id, email, role').in('id', uniqueIds),
      supabase.from('profiles').select('id, name').in('id', uniqueIds),
    ]);

    const nameMap = new Map<string, string>();
    for (const p of profiles || []) {
      if (p.id && p.name) nameMap.set(p.id, p.name);
    }

    for (const u of users || []) {
      if (u.id && u.email) {
        map.set(u.id, {
          userId: u.id,
          email: u.email,
          name: nameMap.get(u.id) || u.email.split('@')[0] || 'User',
          role: u.role || 'user',
        });
      }
    }
    return map;
  };

  const getUserContactById = async (
    userId: string,
  ): Promise<ResolvedUserContact | null> => {
    const map = await getUserContactsByIds([userId]);
    return map.get(userId) || null;
  };

  const getOrderContext = async (
    orderId: string,
  ): Promise<ResolvedOrderContext | null> => {
    const { data, error } = await supabase
      .from('orders')
      .select(`
        id,
        order_number,
        user_id,
        status,
        payment_status,
        payment_method,
        subtotal,
        discount_total,
        shipping_total,
        tax_total,
        grand_total,
        currency,
        customer_name,
        shipping_address_snapshot,
        created_at,
        seller_orders (
          id,
          seller_order_number,
          shop_id,
          seller_id,
          shop_name_snapshot,
          status,
          rejection_reason,
          total_amount,
          currency,
          items:order_items (
            product_id,
            product_name,
            quantity,
            unit_price,
            line_total
          )
        )
      `)
      .eq('id', orderId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    const sellerIds = (data.seller_orders || [])
      .map((so: any) => so.seller_id)
      .filter(Boolean);
    const contacts = await getUserContactsByIds([data.user_id, ...sellerIds]);
    const customerContact = contacts.get(data.user_id);

    const sellerOrders: ResolvedSellerOrderSummary[] = (data.seller_orders || []).map(
      (so: any) => {
        const sellerContact = contacts.get(so.seller_id);
        return {
          sellerOrderId: so.id,
          sellerOrderNumber: so.seller_order_number,
          shopId: so.shop_id,
          sellerId: so.seller_id,
          sellerEmail: sellerContact?.email ?? null,
          sellerName: sellerContact?.name || so.shop_name_snapshot || 'Seller',
          shopName: so.shop_name_snapshot,
          status: so.status,
          rejectionReason: so.rejection_reason ?? null,
          totalAmount: Number(so.total_amount ?? 0),
          currency: so.currency || data.currency || 'INR',
          items: (so.items || []).map((it: any) => ({
            productId: it.product_id ?? null,
            productName: it.product_name,
            quantity: Number(it.quantity ?? 0),
            unitPrice: Number(it.unit_price ?? 0),
            lineTotal: Number(it.line_total ?? 0),
          })),
        };
      },
    );

    return {
      orderId: data.id,
      orderNumber: data.order_number,
      customerId: data.user_id,
      customerEmail: customerContact?.email ?? null,
      customerName: data.customer_name || customerContact?.name || 'Customer',
      status: data.status,
      paymentStatus: data.payment_status,
      paymentMethod: data.payment_method ?? null,
      subtotal: Number(data.subtotal ?? 0),
      discountTotal: Number(data.discount_total ?? 0),
      shippingTotal: Number(data.shipping_total ?? 0),
      taxTotal: Number(data.tax_total ?? 0),
      grandTotal: Number(data.grand_total ?? 0),
      currency: data.currency || 'INR',
      shippingAddressText: formatAddressSnapshot(data.shipping_address_snapshot),
      createdAt: data.created_at,
      sellerOrders,
    };
  };

  return {
    getUserContactById,

    async getAdminAlertEmails(): Promise<string[]> {
      if (configuredAdminEmails.length > 0) {
        return configuredAdminEmails;
      }

      const { data, error } = await supabase
        .from('users')
        .select('email')
        .eq('role', 'admin');

      if (error || !Array.isArray(data)) {
        return [];
      }
      return Array.from(new Set(data.map((u: any) => u.email).filter(Boolean)));
    },

    async getAdminUsers(): Promise<ResolvedUserContact[]> {
      const { data, error } = await supabase
        .from('users')
        .select('id, email, role')
        .eq('role', 'admin');

      if (error || !Array.isArray(data) || data.length === 0) {
        return [];
      }

      const adminIds = data.map((u: any) => u.id).filter(Boolean);
      const map = await getUserContactsByIds(adminIds);
      return adminIds
        .map((id: string) => map.get(id))
        .filter((contact): contact is ResolvedUserContact => Boolean(contact));
    },

    async getUsersByRecipientRoles(roles: string[]): Promise<ResolvedUserContact[]> {
      const dbRoles = new Set<string>();
      for (const role of roles) {
        const normalized = role.trim().toLowerCase();
        if (normalized === 'customer' || normalized === 'user') {
          dbRoles.add('user');
        } else if (
          normalized === 'shopkeeper' ||
          normalized === 'wholesaler' ||
          normalized === 'admin'
        ) {
          dbRoles.add(normalized);
        }
      }

      if (dbRoles.size === 0) return [];

      const { data, error } = await supabase
        .from('users')
        .select('id')
        .in('role', Array.from(dbRoles));

      if (error || !Array.isArray(data) || data.length === 0) {
        return [];
      }

      const ids = data.map((u: any) => u.id).filter(Boolean);
      const map = await getUserContactsByIds(ids);
      return ids
        .map((id: string) => map.get(id))
        .filter((contact): contact is ResolvedUserContact => Boolean(contact));
    },

    getOrderContext,

    async getSellerOrderContext(sellerOrderId: string) {
      const { data, error } = await supabase
        .from('seller_orders')
        .select('id, order_id')
        .eq('id', sellerOrderId)
        .maybeSingle();

      if (error || !data?.order_id) {
        return null;
      }

      const order = await getOrderContext(data.order_id);
      if (!order) return null;

      const sellerOrder = order.sellerOrders.find(
        (so) => so.sellerOrderId === sellerOrderId,
      );
      if (!sellerOrder) return null;

      return { order, sellerOrder };
    },

    async getShopOwnerContact(shopId: string) {
      const { data, error } = await supabase
        .from('shops')
        .select('id, name, owner_id')
        .eq('id', shopId)
        .maybeSingle();

      if (error || !data) return null;
      const owner = await getUserContactById(data.owner_id);

      return {
        shopId: data.id,
        shopName: data.name,
        ownerId: data.owner_id,
        ownerEmail: owner?.email ?? null,
        ownerName: owner?.name || 'Shopkeeper',
      };
    },

    async getLowStockProductsByIds(productIds: string[], threshold: number) {
      const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
      if (uniqueIds.length === 0) return [];

      const { data, error } = await supabase
        .from('products')
        .select('id, name, quantity, owner_id, shop_id, is_deleted')
        .in('id', uniqueIds)
        .eq('is_deleted', false)
        .lte('quantity', threshold);

      if (error || !Array.isArray(data)) {
        return [];
      }

      return data.map((p: any) => ({
        productId: p.id,
        productName: p.name,
        quantity: Number(p.quantity ?? 0),
        ownerId: p.owner_id,
        shopId: p.shop_id ?? null,
      }));
    },

    async getBackInStockRecipients(productId: string): Promise<ResolvedUserContact[]> {
      const [{ data: subs }, { data: wishlist }] = await Promise.all([
        supabase
          .from('product_alert_subscriptions')
          .select('user_id')
          .eq('product_id', productId)
          .eq('alert_type', 'back_in_stock')
          .eq('status', 'active'),
        supabase
          .from('wishlist_items')
          .select('user_id')
          .eq('product_id', productId)
          .eq('notify_back_in_stock', true),
      ]);

      const userIds = Array.from(
        new Set([
          ...((subs || []).map((r: any) => r.user_id).filter(Boolean)),
          ...((wishlist || []).map((r: any) => r.user_id).filter(Boolean)),
        ]),
      );

      if (userIds.length === 0) return [];
      const contacts = await getUserContactsByIds(userIds);
      return userIds
        .map((id) => contacts.get(id))
        .filter((contact): contact is ResolvedUserContact => Boolean(contact));
    },

    async getPriceDropRecipients(productId: string, newPrice: number) {
      const [{ data: subs }, { data: wishlist }] = await Promise.all([
        supabase
          .from('product_alert_subscriptions')
          .select('user_id, target_price, last_notified_price')
          .eq('product_id', productId)
          .eq('alert_type', 'price_drop')
          .eq('status', 'active'),
        supabase
          .from('wishlist_items')
          .select('user_id')
          .eq('product_id', productId)
          .eq('notify_price_drop', true),
      ]);

      const subByUser = new Map<
        string,
        { targetPrice: number | null; lastNotifiedPrice: number | null }
      >();
      for (const row of subs || []) {
        if (!row.user_id) continue;
        subByUser.set(row.user_id, {
          targetPrice: row.target_price != null ? Number(row.target_price) : null,
          lastNotifiedPrice:
            row.last_notified_price != null ? Number(row.last_notified_price) : null,
        });
      }

      const wishlistSet = new Set<string>(
        (wishlist || []).map((r: any) => r.user_id).filter(Boolean),
      );

      const candidateIds = new Set<string>([...subByUser.keys(), ...wishlistSet]);
      const eligibleIds: string[] = [];

      for (const userId of candidateIds) {
        const sub = subByUser.get(userId);
        if (sub) {
          if (sub.lastNotifiedPrice !== null && sub.lastNotifiedPrice === newPrice) {
            continue;
          }
          if (sub.targetPrice !== null && newPrice > sub.targetPrice) {
            continue;
          }
        }
        eligibleIds.push(userId);
      }

      if (eligibleIds.length === 0) return [];
      const contacts = await getUserContactsByIds(eligibleIds);

      return eligibleIds
        .map((userId) => {
          const contact = contacts.get(userId);
          if (!contact) return null;
          const hasSub = subByUser.has(userId);
          const hasWishlist = wishlistSet.has(userId);
          return {
            ...contact,
            targetPrice: subByUser.get(userId)?.targetPrice ?? null,
            source:
              hasSub && hasWishlist
                ? ('both' as const)
                : hasSub
                  ? ('subscription' as const)
                  : ('wishlist' as const),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
    },

    async markProductAlertsNotified({
      productId,
      alertType,
      userIds,
      notifiedPrice,
    }) {
      if (userIds.length === 0) return;
      const nowIso = new Date().toISOString();

      if (alertType === 'back_in_stock') {
        await supabase
          .from('product_alert_subscriptions')
          .update({
            status: 'notified',
            last_notified_at: nowIso,
          })
          .eq('product_id', productId)
          .eq('alert_type', 'back_in_stock')
          .eq('status', 'active')
          .in('user_id', userIds);

        // One-shot reset on wishlist back-in-stock flag so user isn't spammed repeatedly
        await supabase
          .from('wishlist_items')
          .update({ notify_back_in_stock: false })
          .eq('product_id', productId)
          .in('user_id', userIds);
        return;
      }

      await supabase
        .from('product_alert_subscriptions')
        .update({
          last_notified_at: nowIso,
          last_notified_price: notifiedPrice ?? null,
        })
        .eq('product_id', productId)
        .eq('alert_type', 'price_drop')
        .eq('status', 'active')
        .in('user_id', userIds);
    },
  };
};
