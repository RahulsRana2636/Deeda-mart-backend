import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  OrderRepository,
  CreateOrderAtomicParams,
  FindOrdersByCustomerParams,
  FindAllOrdersForAdminParams,
  FindSellerOrdersParams,
  ReorderProductSnapshot,
} from '../../application/ports/OrderRepository.js';
import type {
  OrderDTO,
  SellerOrderDTO,
  PaginatedOrdersDTO,
  PaginatedSellerOrdersDTO,
  OrderStatusHistoryDTO,
} from '../../application/dto/OrderDTO.js';
import type { CancelOrderInputDTO, UpdateOrderStatusInputDTO } from '../../application/dto/OrderActionDTO.js';
import { OrderMapper } from '../mappers/OrderMapper.js';
import {
  ValidationError,
  NotFoundError,
  ForbiddenError,
  ConflictError,
  DomainError,
} from '../../../../shared/errors/DomainErrors.js';

export const createSupabaseOrderRepository = (supabase: SupabaseClient): OrderRepository => {
  const fetchShopsMap = async (shopIds: string[]): Promise<Map<string, any>> => {
    const map = new Map<string, any>();
    const uniqueIds = Array.from(new Set(shopIds.filter(Boolean)));
    if (uniqueIds.length === 0) return map;

    const { data, error } = await supabase
      .from('shops')
      .select('id, name, location, category, banner_url, average_rating, delivery_rating, service_rating, review_count')
      .in('id', uniqueIds);

    if (!error && Array.isArray(data)) {
      for (const shop of data) {
        map.set(shop.id, shop);
      }
    }
    return map;
  };

  const enrichRawOrdersWithShops = async (rows: any[]): Promise<any[]> => {
    if (!Array.isArray(rows) || rows.length === 0) return rows;

    const shopIds = rows.flatMap((row) =>
      (row.seller_orders || []).map((so: any) => so.shop_id).filter(Boolean),
    );
    const shopsMap = await fetchShopsMap(shopIds);
    if (shopsMap.size === 0) return rows;

    return rows.map((row) => ({
      ...row,
      seller_orders: (row.seller_orders || []).map((so: any) => ({
        ...so,
        shop: shopsMap.get(so.shop_id) || so.shop || null,
      })),
    }));
  };

  const fetchShipmentsBySellerOrderIds = async (
    sellerOrderIds: string[],
  ): Promise<Map<string, any[]>> => {
    const map = new Map<string, any[]>();
    const uniqueIds = Array.from(new Set(sellerOrderIds.filter(Boolean)));
    if (uniqueIds.length === 0) return map;

    const { data, error } = await supabase
      .from('shipments')
      .select(`
        id,
        shipment_number,
        seller_order_id,
        courier_code,
        courier_name,
        service_type,
        tracking_number,
        tracking_url,
        label_url,
        status,
        estimated_delivery_at,
        pickup_scheduled_at,
        pickup_slot,
        pickup_token,
        picked_up_at,
        delivered_at,
        delivery_attempts,
        max_delivery_attempts,
        last_failure_reason,
        next_retry_at,
        pod_image_url,
        pod_receiver_name,
        current_location,
        items:shipment_items (id, order_item_id, product_name, quantity)
      `)
      .in('seller_order_id', uniqueIds)
      .order('created_at', { ascending: true });

    if (error || !Array.isArray(data)) {
      return map;
    }

    for (const row of data) {
      const list = map.get(row.seller_order_id) || [];
      list.push(row);
      map.set(row.seller_order_id, list);
    }
    return map;
  };

  return {
    async createOrderAtomically(params: CreateOrderAtomicParams): Promise<OrderDTO> {
      const { data, error } = await supabase.rpc('create_order_atomic', {
        p_user_id: params.userId,
        p_shipping_address_id: params.shippingAddressId,
        p_idempotency_key: params.idempotencyKey,
        p_idempotency_hash: params.idempotencyHash,
        p_notes: params.notes || null,
        p_payment_method: params.paymentMethod || 'cod',
        p_reservation_ttl_seconds: params.reservationTtlSeconds ?? 900,
        p_buyer_gstin: params.buyerGstin || null,
        p_buyer_business_name: params.buyerBusinessName || null,
        p_coupon_code: params.couponCode || null,
        p_redeem_loyalty_points: Boolean(params.redeemLoyaltyPoints),
        p_loyalty_points_requested: params.loyaltyPoints ?? null,
      });

      if (error) {
        const errorMsg = error.message || '';

        if (errorMsg.includes('INVALID_BUYER_GSTIN')) {
          throw new ValidationError(errorMsg.replace(/^.*INVALID_BUYER_GSTIN:\s*/, ''));
        }

        if (
          errorMsg.includes('INVALID_COUPON_CODE') ||
          errorMsg.includes('COUPON_INACTIVE') ||
          errorMsg.includes('COUPON_NOT_STARTED') ||
          errorMsg.includes('COUPON_EXPIRED') ||
          errorMsg.includes('COUPON_NOT_ELIGIBLE_USER') ||
          errorMsg.includes('COUPON_FIRST_ORDER_ONLY') ||
          errorMsg.includes('COUPON_USAGE_LIMIT_REACHED') ||
          errorMsg.includes('COUPON_USER_LIMIT_REACHED') ||
          errorMsg.includes('COUPON_NO_ELIGIBLE_ITEMS') ||
          errorMsg.includes('COUPON_MIN_ORDER_NOT_MET') ||
          errorMsg.includes('COUPON_ZERO_DISCOUNT') ||
          errorMsg.includes('COUPON_NOT_STACKABLE_WITH_PROMO') ||
          errorMsg.includes('FLASH_SALE_SOLD_OUT') ||
          errorMsg.includes('FLASH_SALE_USER_LIMIT_EXCEEDED') ||
          errorMsg.includes('INSUFFICIENT_LOYALTY_POINTS') ||
          errorMsg.includes('LOYALTY_MIN_REDEEM_NOT_MET')
        ) {
          throw new ValidationError(
            errorMsg.replace(
              /^.*?(?:INVALID_COUPON_CODE|COUPON_[A-Z_]+|FLASH_SALE_[A-Z_]+|INSUFFICIENT_LOYALTY_POINTS|LOYALTY_MIN_REDEEM_NOT_MET):\s*/,
              '',
            ),
          );
        }

        if (errorMsg.includes('COUPON_NOT_FOUND')) {
          throw new NotFoundError(errorMsg.replace(/^.*COUPON_NOT_FOUND:\s*/, ''));
        }

        if (errorMsg.includes('INVALID_PAYMENT_METHOD')) {
          throw new ValidationError(errorMsg.replace(/^.*INVALID_PAYMENT_METHOD:\s*/, ''));
        }
        if (errorMsg.includes('INSUFFICIENT_STOCK')) {
          throw new ValidationError(errorMsg.replace(/^.*INSUFFICIENT_STOCK:\s*/, ''));
        }
        if (errorMsg.includes('CART_EMPTY')) {
          throw new ValidationError('Cannot create an order with an empty cart');
        }
        if (errorMsg.includes('CART_NOT_FOUND')) {
          throw new NotFoundError('Active cart not found');
        }
        if (errorMsg.includes('INVALID_ADDRESS')) {
          throw new NotFoundError('Shipping address does not exist');
        }
        if (errorMsg.includes('FORBIDDEN')) {
          throw new ForbiddenError('Shipping address does not belong to this user');
        }
        if (errorMsg.includes('IDEMPOTENCY_CONFLICT')) {
          throw new ConflictError('Idempotency key was previously used with different order parameters');
        }
        if (errorMsg.includes('PRODUCT_NOT_FOUND')) {
          throw new NotFoundError(errorMsg.replace(/^.*PRODUCT_NOT_FOUND:\s*/, ''));
        }
        if (errorMsg.includes('PRODUCT_UNAVAILABLE')) {
          throw new ValidationError(errorMsg.replace(/^.*PRODUCT_UNAVAILABLE:\s*/, ''));
        }

        throw new DomainError(`Order creation failed: ${errorMsg}`);
      }

      return OrderMapper.sanitizeForCustomer(OrderMapper.toDTO(data));
    },

    async findById(orderId: string): Promise<OrderDTO | null> {
      const { data, error } = await supabase
        .from('orders')
        .select(`
          *,
          seller_orders:seller_orders (
            *,
            items:order_items (*)
          )
        `)
        .eq('id', orderId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch order: ${error.message}`);
      }

      if (!data) return null;

      const shopIds = (data.seller_orders || []).map((so: any) => so.shop_id).filter(Boolean);
      const sellerOrderIds = (data.seller_orders || []).map((so: any) => so.id).filter(Boolean);
      const [shopsMap, paymentRes, shipmentsMap] = await Promise.all([
        fetchShopsMap(shopIds),
        supabase
          .from('payments')
          .select('gateway, gateway_order_id, gateway_payment_id, paid_at, failure_reason, metadata')
          .eq('order_id', orderId)
          .maybeSingle(),
        fetchShipmentsBySellerOrderIds(sellerOrderIds),
      ]);

      const enrichedRow = {
        ...data,
        payment: !paymentRes.error ? paymentRes.data : null,
        seller_orders: (data.seller_orders || []).map((so: any) => ({
          ...so,
          shop: shopsMap.get(so.shop_id) || null,
          shipments: shipmentsMap.get(so.id) || [],
        })),
      };

      const dto = OrderMapper.toDTO(enrichedRow);
      if ((data as any).user_id) {
        (dto as any).userId = (data as any).user_id;
      }
      return dto;
    },

    async findByUserId(userId: string): Promise<OrderDTO[]> {
      const { data, error } = await supabase
        .from('orders')
        .select(`
          *,
          seller_orders:seller_orders (
            *,
            items:order_items (*)
          )
        `)
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (error) {
        throw new DomainError(`Failed to fetch orders: ${error.message}`);
      }

      const enriched = await enrichRawOrdersWithShops(data || []);
      return enriched.map((row) => OrderMapper.toDTO(row));
    },

    async findOrdersByCustomer(params: FindOrdersByCustomerParams): Promise<PaginatedOrdersDTO> {
      const offset = (params.page - 1) * params.limit;

      let matchedSearchOrderIds: string[] | null = null;
      const cleanSearch = params.search
        ? params.search.trim().replace(/[%_(),]/g, '')
        : '';

      if (cleanSearch.length > 0) {
        const [{ data: soMatches }, { data: itemMatches }] = await Promise.all([
          supabase
            .from('seller_orders')
            .select('order_id, parent:orders!inner(user_id)')
            .eq('parent.user_id', params.userId)
            .or(`seller_order_number.ilike.%${cleanSearch}%,shop_name_snapshot.ilike.%${cleanSearch}%`),
          supabase
            .from('order_items')
            .select('seller_order:seller_orders!inner(order_id, parent:orders!inner(user_id))')
            .eq('seller_order.parent.user_id', params.userId)
            .ilike('product_name', `%${cleanSearch}%`),
        ]);

        const idSet = new Set<string>();
        for (const row of soMatches || []) {
          if ((row as any).order_id) idSet.add((row as any).order_id);
        }
        for (const row of itemMatches || []) {
          const sellerOrder = Array.isArray((row as any).seller_order)
            ? (row as any).seller_order[0]
            : (row as any).seller_order;
          if (sellerOrder?.order_id) idSet.add(sellerOrder.order_id);
        }
        matchedSearchOrderIds = Array.from(idSet);
      }

      let query = supabase
        .from('orders')
        .select(`
          *,
          seller_orders:seller_orders (
            *,
            items:order_items (*)
          )
        `, { count: 'exact' })
        .eq('user_id', params.userId);

      if (params.status) {
        if (params.status.includes(',')) {
          const statuses = params.status
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (statuses.length > 0) {
            query = query.in('status', statuses);
          }
        } else {
          query = query.eq('status', params.status);
        }
      }

      if (params.paymentStatus) {
        query = query.eq('payment_status', params.paymentStatus);
      }

      if (params.startDate) {
        const normalizedStart =
          params.startDate.length === 10 ? `${params.startDate}T00:00:00.000Z` : params.startDate;
        query = query.gte('created_at', normalizedStart);
      }

      if (params.endDate) {
        const normalizedEnd =
          params.endDate.length === 10 ? `${params.endDate}T23:59:59.999Z` : params.endDate;
        query = query.lte('created_at', normalizedEnd);
      }

      if (cleanSearch.length > 0) {
        if (matchedSearchOrderIds && matchedSearchOrderIds.length > 0) {
          query = query.or(
            `order_number.ilike.%${cleanSearch}%,id.in.(${matchedSearchOrderIds.join(',')})`,
          );
        } else {
          query = query.ilike('order_number', `%${cleanSearch}%`);
        }
      }

      const sortAscending = params.sort === 'asc';
      query = query
        .order('created_at', { ascending: sortAscending })
        .range(offset, offset + params.limit - 1);

      const { data, count, error } = await query;

      if (error) {
        throw new DomainError(`Failed to fetch orders: ${error.message}`);
      }

      const enriched = await enrichRawOrdersWithShops(data || []);
      const customerSoIds = enriched.flatMap((row) =>
        (row.seller_orders || []).map((so: any) => so.id).filter(Boolean),
      );
      const customerShipmentsMap = await fetchShipmentsBySellerOrderIds(customerSoIds);
      const withShipments = enriched.map((row) => ({
        ...row,
        seller_orders: (row.seller_orders || []).map((so: any) => ({
          ...so,
          shipments: customerShipmentsMap.get(so.id) || [],
        })),
      }));

      const total = count || 0;
      return {
        orders: withShipments.map((row) => OrderMapper.sanitizeForCustomer(OrderMapper.toDTO(row))),
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.ceil(total / params.limit) || 1,
      };
    },

    async findSellerOrders(params: FindSellerOrdersParams): Promise<PaginatedSellerOrdersDTO> {
      const offset = (params.page - 1) * params.limit;
      let query = supabase
        .from('seller_orders')
        .select(`
          *,
          items:order_items (*),
          parentOrder:orders!inner (
            id,
            order_number,
            status,
            payment_status,
            payment_method,
            customer_name,
            customer_phone,
            shipping_address_snapshot,
            notes
          )
        `, { count: 'exact' })
        .neq('status', 'pending')
        .neq('status', 'payment_failed')
        .neq('parentOrder.status', 'pending_payment')
        .neq('parentOrder.status', 'payment_failed')
        .neq('parentOrder.payment_status', 'failed');

      if (!params.includeAllSellers) {
        query = query.eq('seller_id', params.sellerId);
      }

      if (params.status) {
        if (params.status.includes(',')) {
          const statuses = params.status
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (statuses.length > 0) {
            query = query.in('status', statuses);
          }
        } else {
          query = query.eq('status', params.status);
        }
      }
      if (params.shopId) {
        query = query.eq('shop_id', params.shopId);
      }
      if (params.search) {
        const cleanSearch = params.search.trim().replace(/[%_(),]/g, '');
        if (cleanSearch.length > 0) {
          query = query.ilike('seller_order_number', `%${cleanSearch}%`);
        }
      }
      if (params.startDate) {
        const normalizedStart =
          params.startDate.length === 10 ? `${params.startDate}T00:00:00.000Z` : params.startDate;
        query = query.gte('created_at', normalizedStart);
      }
      if (params.endDate) {
        const normalizedEnd =
          params.endDate.length === 10 ? `${params.endDate}T23:59:59.999Z` : params.endDate;
        query = query.lte('created_at', normalizedEnd);
      }

      query = query
        .order('created_at', { ascending: false })
        .range(offset, offset + params.limit - 1);

      let pendingCountQuery = supabase
        .from('seller_orders')
        .select('id, parentOrder:orders!inner(id, status, payment_status)', { count: 'exact', head: true })
        .eq('status', 'placed')
        .neq('parentOrder.status', 'pending_payment')
        .neq('parentOrder.status', 'payment_failed')
        .neq('parentOrder.payment_status', 'failed');

      if (!params.includeAllSellers) {
        pendingCountQuery = pendingCountQuery.eq('seller_id', params.sellerId);
      }

      const [{ data, count, error }, pendingRes] = await Promise.all([query, pendingCountQuery]);

      if (error) {
        throw new DomainError(`Failed to fetch seller orders: ${error.message}`);
      }

      const total = count || 0;
      const pendingCount = pendingRes?.count ?? 0;
      const sellerSoIds = (data || []).map((row: any) => row.id).filter(Boolean);
      const sellerProductIds = Array.from(
        new Set(
          (data || [])
            .flatMap((row: any) => (row.items || []).map((oi: any) => oi.product_id))
            .filter(Boolean),
        ),
      );

      const [sellerShipmentsMap, productSpecsRes] = await Promise.all([
        fetchShipmentsBySellerOrderIds(sellerSoIds),
        sellerProductIds.length > 0
          ? supabase
              .from('products')
              .select('id, weight, height, width, depth')
              .in('id', sellerProductIds)
          : Promise.resolve({ data: [] }),
      ]);

      const productSpecsMap = new Map<string, any>();
      for (const p of productSpecsRes.data || []) {
        productSpecsMap.set(String(p.id), p);
      }

      return {
        sellerOrders: (data || []).map((row) =>
          OrderMapper.toSellerOrderDTO({
            ...row,
            items: (row.items || []).map((oi: any) => {
              const prod = oi.product_id ? productSpecsMap.get(String(oi.product_id)) : undefined;
              return {
                ...oi,
                productWeightKg: prod?.weight != null ? Number(prod.weight) : null,
                productLengthCm: prod?.depth != null ? Number(prod.depth) : null,
                productWidthCm: prod?.width != null ? Number(prod.width) : null,
                productHeightCm: prod?.height != null ? Number(prod.height) : null,
              };
            }),
            shipments: sellerShipmentsMap.get(row.id) || [],
          }),
        ),
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.ceil(total / params.limit) || 1,
        pendingCount,
      };
    },

    async findStatusHistoryByOrderId(orderId: string): Promise<OrderStatusHistoryDTO[]> {
      const { data: sellerOrderRows, error: soError } = await supabase
        .from('seller_orders')
        .select('id')
        .eq('order_id', orderId);

      if (soError) {
        throw new DomainError(`Failed to fetch seller sub-orders for status history: ${soError.message}`);
      }

      const sellerOrderIds = (sellerOrderRows || []).map((r) => r.id);

      let query = supabase.from('order_status_history').select('*');
      if (sellerOrderIds.length > 0) {
        query = query.or(`order_id.eq.${orderId},seller_order_id.in.(${sellerOrderIds.join(',')})`);
      } else {
        query = query.eq('order_id', orderId);
      }

      const { data, error } = await query.order('created_at', { ascending: true });

      if (error) {
        throw new DomainError(`Failed to fetch status history: ${error.message}`);
      }

      return (data || []).map((row) => OrderMapper.toHistoryDTO(row));
    },

    async findReorderProductsByIds(productIds: string[]): Promise<ReorderProductSnapshot[]> {
      const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
      if (uniqueIds.length === 0) return [];

      const { data, error } = await supabase
        .from('products')
        .select('id, name, availability, quantity, reserved_quantity, available_quantity, price, discount_price')
        .in('id', uniqueIds);

      if (error) {
        throw new DomainError(`Failed to inspect products for reorder: ${error.message}`);
      }

      return (data || []).map((p: any) => ({
        id: p.id,
        name: p.name,
        availability: p.availability,
        quantity:
          p.available_quantity !== undefined && p.available_quantity !== null
            ? Number(p.available_quantity)
            : Math.max(0, Number(p.quantity || 0) - Number(p.reserved_quantity || 0)),
        price: Number(p.price || 0),
        discountPrice: p.discount_price !== undefined && p.discount_price !== null
          ? Number(p.discount_price)
          : null,
      }));
    },

    async cancelOrderAtomically(params: CancelOrderInputDTO): Promise<OrderDTO> {
      const { data, error } = await supabase.rpc('cancel_order_atomic', {
        p_order_id: params.orderId,
        p_user_id: params.userId,
        p_user_role: params.userRole,
        p_reason: params.reason || null,
      });

      if (error) {
        const errorMsg = error.message || '';

        if (error.code === '55P03' || errorMsg.includes('lock timeout')) {
          throw new ConflictError('Order cancellation temporarily blocked by concurrent update. Please retry.');
        }
        if (errorMsg.includes('ORDER_NOT_FOUND')) {
          throw new NotFoundError(errorMsg.replace(/^.*ORDER_NOT_FOUND:\s*/, ''));
        }
        if (errorMsg.includes('FORBIDDEN')) {
          throw new ForbiddenError(errorMsg.replace(/^.*FORBIDDEN:\s*/, ''));
        }
        if (errorMsg.includes('ORDER_ALREADY_CANCELLED')) {
          throw new ConflictError(errorMsg.replace(/^.*ORDER_ALREADY_CANCELLED:\s*/, ''));
        }
        if (
          errorMsg.includes('CANNOT_CANCEL_DELIVERED') ||
          errorMsg.includes('CANNOT_CANCEL_SHIPPED') ||
          errorMsg.includes('CANNOT_CANCEL_FULFILLED') ||
          errorMsg.includes('CANNOT_CANCEL_IN_TRANSIT')
        ) {
          throw new ValidationError(errorMsg.replace(/^.*CANNOT_CANCEL_[^:]+:\s*/, ''));
        }

        throw new DomainError(`Order cancellation failed: ${errorMsg}`);
      }

      return OrderMapper.sanitizeForCustomer(OrderMapper.toDTO(data));
    },

    async cancelSellerOrderAtomically(params) {
      const { data, error } = await supabase.rpc('cancel_seller_order_atomic', {
        p_order_id: params.orderId,
        p_seller_order_id: params.sellerOrderId,
        p_user_id: params.userId,
        p_user_role: params.userRole,
        p_reason: params.reason || null,
      });

      if (error) {
        const errorMsg = error.message || '';
        if (error.code === '55P03' || errorMsg.includes('lock timeout')) {
          throw new ConflictError('Package cancellation temporarily blocked by concurrent update. Please retry.');
        }
        if (errorMsg.includes('ORDER_NOT_FOUND') || errorMsg.includes('SELLER_ORDER_NOT_FOUND')) {
          throw new NotFoundError(errorMsg.replace(/^.*_NOT_FOUND:\s*/, ''));
        }
        if (errorMsg.includes('FORBIDDEN')) {
          throw new ForbiddenError(errorMsg.replace(/^.*FORBIDDEN:\s*/, ''));
        }
        if (errorMsg.includes('ORDER_ALREADY_CANCELLED')) {
          throw new ConflictError(errorMsg.replace(/^.*ORDER_ALREADY_CANCELLED:\s*/, ''));
        }
        if (errorMsg.includes('CANNOT_CANCEL_')) {
          throw new ValidationError(errorMsg.replace(/^.*CANNOT_CANCEL_[^:]+:\s*/, ''));
        }
        throw new DomainError(`Package cancellation failed: ${errorMsg}`);
      }

      return data;
    },

    async updateSellerOrderStatusAtomically(params: UpdateOrderStatusInputDTO): Promise<SellerOrderDTO> {
      const { data, error } = await supabase.rpc('update_seller_order_status_atomic', {
        p_seller_order_id: params.sellerOrderId,
        p_new_status: params.newStatus,
        p_user_id: params.userId,
        p_user_role: params.userRole,
        p_reason: params.reason || null,
      });

      if (error) {
        const errorMsg = error.message || '';

        if (error.code === '55P03' || errorMsg.includes('lock timeout')) {
          throw new ConflictError('Seller order update temporarily blocked by concurrent update. Please retry.');
        }
        if (errorMsg.includes('SELLER_ORDER_NOT_FOUND')) {
          throw new NotFoundError(errorMsg.replace(/^.*SELLER_ORDER_NOT_FOUND:\s*/, ''));
        }
        if (errorMsg.includes('FORBIDDEN')) {
          throw new ForbiddenError(errorMsg.replace(/^.*FORBIDDEN:\s*/, ''));
        }
        if (errorMsg.includes('INVALID_STATUS_TRANSITION')) {
          throw new ValidationError(errorMsg.replace(/^.*INVALID_STATUS_TRANSITION:\s*/, ''));
        }
        if (errorMsg.includes('PAYMENT_REQUIRED')) {
          throw new ConflictError(errorMsg.replace(/^.*PAYMENT_REQUIRED:\s*/, ''));
        }
        if (errorMsg.includes('REJECTION_REASON_REQUIRED')) {
          throw new ValidationError(errorMsg.replace(/^.*REJECTION_REASON_REQUIRED:\s*/, ''));
        }

        throw new DomainError(`Seller order status update failed: ${errorMsg}`);
      }

      return OrderMapper.toSellerOrderDTO(data);
    },

    async findAllOrdersForAdmin(params: FindAllOrdersForAdminParams): Promise<PaginatedOrdersDTO> {
      const page = Math.max(1, Number(params.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let query = supabase
        .from('orders')
        .select(
          `
          *,
          seller_orders:seller_orders (
            *,
            items:order_items (*)
          )
        `,
          { count: 'exact' },
        )
        .order('created_at', { ascending: false });

      if (params.status && params.status !== 'all') {
        const statuses = params.status
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (statuses.length === 1) query = query.eq('status', statuses[0]);
        else if (statuses.length > 1) query = query.in('status', statuses);
      }

      if (params.paymentStatus && params.paymentStatus !== 'all') {
        query = query.eq('payment_status', params.paymentStatus.trim());
      }
      if (params.paymentMethod && params.paymentMethod !== 'all') {
        query = query.eq('payment_method', params.paymentMethod.trim());
      }
      if (params.startDate) {
        query = query.gte('created_at', params.startDate);
      }
      if (params.endDate) {
        query = query.lte('created_at', params.endDate);
      }
      if (params.search && params.search.trim()) {
        const q = params.search.trim();
        query = query.or(
          `order_number.ilike.%${q}%,customer_name.ilike.%${q}%,customer_phone.ilike.%${q}%`,
        );
      }

      const { data, error, count } = await query.range(from, to);
      if (error) {
        throw new DomainError(`Failed to fetch admin orders: ${error.message}`);
      }

      const enriched = await enrichRawOrdersWithShops(data || []);
      const orders = enriched.map((row: any) => {
        const dto = OrderMapper.toDTO(row);
        (dto as any).userId = row.user_id;
        return dto;
      });
      const total = count || 0;

      return {
        orders,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    },

    async adminOverrideOrderStatus({ orderId, actorId, newStatus, reason }) {
      const { data: existing, error: fetchErr } = await supabase
        .from('orders')
        .select('id, status')
        .eq('id', orderId)
        .maybeSingle();

      if (fetchErr) throw new DomainError(`Failed to load order: ${fetchErr.message}`);
      if (!existing) throw new NotFoundError('Order not found');

      if (newStatus === 'cancelled') {
        return this.cancelOrderAtomically({
          orderId,
          userId: actorId,
          userRole: 'admin',
          reason,
        });
      }

      const { error: updErr } = await supabase
        .from('orders')
        .update({ status: newStatus })
        .eq('id', orderId);

      if (updErr) throw new DomainError(`Failed to update order status: ${updErr.message}`);

      await supabase.from('order_status_history').insert([
        {
          order_id: orderId,
          previous_status: existing.status,
          new_status: newStatus,
          changed_by: actorId,
          reason,
          metadata: { adminOverride: true },
        },
      ]);

      const updated = await this.findById(orderId);
      if (!updated) throw new NotFoundError('Order not found after update');
      return updated;
    },
  };
};
