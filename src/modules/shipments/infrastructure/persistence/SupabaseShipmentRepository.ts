import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreateShipmentAtomicParams,
  FindSellerShipmentsParams,
  ReassignCourierParams,
  RecordWebhookEventParams,
  SellerOrderShipmentContext,
  ShipmentRepository,
  TransitionShipmentStatusParams,
} from '../../application/ports/ShipmentRepository.js';
import type { PaginatedShipmentsDTO, ShipmentDTO } from '../../application/dto/ShipmentDTO.js';
import { ShipmentMapper } from '../mappers/ShipmentMapper.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

const SHIPMENT_SELECT = `
  *,
  items:shipment_items (*),
  events:shipment_events (*),
  order:orders (id, order_number, customer_name, customer_phone, shipping_address_snapshot),
  seller_order:seller_orders (id, seller_order_number, shop_name_snapshot)
`;

function mapRpcError(errorMessage: string): never {
  if (errorMessage.includes('SELLER_ORDER_NOT_FOUND') || errorMessage.includes('ORDER_NOT_FOUND') || errorMessage.includes('SHIPMENT_NOT_FOUND')) {
    throw new NotFoundError(errorMessage.replace(/^.*?(?:SELLER_ORDER_NOT_FOUND|ORDER_NOT_FOUND|SHIPMENT_NOT_FOUND):\s*/, ''));
  }
  if (errorMessage.includes('FORBIDDEN')) {
    throw new ForbiddenError(errorMessage.replace(/^.*?FORBIDDEN:\s*/, ''));
  }
  if (
    errorMessage.includes('INVALID_ORDER_STATUS') ||
    errorMessage.includes('PAYMENT_REQUIRED') ||
    errorMessage.includes('INVALID_SHIPMENT_ITEMS') ||
    errorMessage.includes('OVER_ALLOCATED_ITEM') ||
    errorMessage.includes('NO_UNSHIPPED_ITEMS') ||
    errorMessage.includes('INVALID_SHIPMENT_TRANSITION')
  ) {
    throw new ValidationError(
      errorMessage.replace(
        /^.*?(?:INVALID_ORDER_STATUS|PAYMENT_REQUIRED|INVALID_SHIPMENT_ITEMS|OVER_ALLOCATED_ITEM|NO_UNSHIPPED_ITEMS|INVALID_SHIPMENT_TRANSITION):\s*/,
        '',
      ),
    );
  }
  if (errorMessage.includes('duplicate key') || errorMessage.includes('unique constraint')) {
    throw new ConflictError('Duplicate shipment or tracking number collision; please retry.');
  }
  throw new DomainError(errorMessage);
}

export const createSupabaseShipmentRepository = (supabase: SupabaseClient): ShipmentRepository => {
  const enrichWithShops = async (rows: any[]): Promise<any[]> => {
    if (!Array.isArray(rows) || rows.length === 0) return rows;
    const shopIds = Array.from(new Set(rows.map((r) => r.shop_id).filter(Boolean)));
    if (shopIds.length === 0) return rows;

    const { data: shops } = await supabase
      .from('shops')
      .select('id, name, location')
      .in('id', shopIds);

    const shopMap = new Map<string, any>();
    for (const s of shops || []) {
      shopMap.set(s.id, s);
    }

    return rows.map((row) => ({
      ...row,
      shop: shopMap.get(row.shop_id) || null,
    }));
  };

  return {
    async getSellerOrderContext(sellerOrderId: string): Promise<SellerOrderShipmentContext | null> {
      const { data: so, error } = await supabase
        .from('seller_orders')
        .select(`
          id,
          seller_order_number,
          order_id,
          shop_id,
          seller_id,
          shop_name_snapshot,
          status,
          total_amount,
          order:orders (
            id,
            order_number,
            payment_method,
            payment_status,
            customer_name,
            customer_phone,
            shipping_address_snapshot
          ),
          items:order_items (
            id,
            product_id,
            product_name,
            quantity
          )
        `)
        .eq('id', sellerOrderId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to load seller order context: ${error.message}`);
      }
      if (!so) return null;

      const parentOrder = Array.isArray((so as any).order)
        ? (so as any).order[0]
        : (so as any).order;

      const productIds = Array.from(
        new Set(((so as any).items || []).map((oi: any) => oi.product_id).filter(Boolean)),
      );

      const [{ data: shop }, { data: existingShipments }, { data: productsData }] = await Promise.all([
        supabase.from('shops').select('id, name, location').eq('id', so.shop_id).maybeSingle(),
        supabase
          .from('shipments')
          .select('id, status, items:shipment_items(order_item_id, quantity)')
          .eq('seller_order_id', sellerOrderId)
          .neq('status', 'cancelled'),
        productIds.length > 0
          ? supabase
              .from('products')
              .select('id, weight, height, width, depth')
              .in('id', productIds)
          : Promise.resolve({ data: [] }),
      ]);

      const productSpecsMap = new Map<
        string,
        { weight?: number | null; height?: number | null; width?: number | null; depth?: number | null }
      >();
      for (const p of productsData || []) {
        productSpecsMap.set(String(p.id), p);
      }

      const shippedByItem = new Map<string, number>();
      for (const shp of existingShipments || []) {
        for (const si of (shp as any).items || []) {
          const prev = shippedByItem.get(si.order_item_id) || 0;
          shippedByItem.set(si.order_item_id, prev + Number(si.quantity || 0));
        }
      }

      return {
        sellerOrderId: so.id,
        sellerOrderNumber: so.seller_order_number,
        orderId: so.order_id,
        orderNumber: parentOrder?.order_number || '',
        shopId: so.shop_id,
        sellerId: so.seller_id,
        shopName: shop?.name || so.shop_name_snapshot,
        shopLocation: shop?.location ?? null,
        status: so.status,
        paymentMethod: parentOrder?.payment_method ?? null,
        paymentStatus: parentOrder?.payment_status || 'unpaid',
        totalAmount: Number(so.total_amount || 0),
        customerName: parentOrder?.customer_name || '',
        customerPhone: parentOrder?.customer_phone ?? null,
        shippingAddressSnapshot: parentOrder?.shipping_address_snapshot,
        items: ((so as any).items || []).map((oi: any) => {
          const qty = Number(oi.quantity || 0);
          const shippedQty = shippedByItem.get(oi.id) || 0;
          const prod = oi.product_id ? productSpecsMap.get(String(oi.product_id)) : undefined;
          return {
            orderItemId: oi.id,
            productId: oi.product_id ?? null,
            productName: oi.product_name,
            quantity: qty,
            shippedQuantity: shippedQty,
            remainingQuantity: Math.max(0, qty - shippedQty),
            weightKg: prod?.weight != null ? Number(prod.weight) : null,
            lengthCm: prod?.depth != null ? Number(prod.depth) : null,
            widthCm: prod?.width != null ? Number(prod.width) : null,
            heightCm: prod?.height != null ? Number(prod.height) : null,
          };
        }),
      };
    },

    async createShipmentAtomically(params: CreateShipmentAtomicParams): Promise<ShipmentDTO> {
      const { data, error } = await supabase.rpc('create_shipment_atomic', {
        p_seller_order_id: params.sellerOrderId,
        p_user_id: params.userId,
        p_user_role: params.userRole,
        p_provider: params.provider,
        p_courier_code: params.courierCode,
        p_courier_name: params.courierName,
        p_service_type: params.serviceType,
        p_tracking_number: params.trackingNumber,
        p_tracking_url: params.trackingUrl,
        p_estimated_delivery_at: params.estimatedDeliveryAt,
        p_shipping_cost: params.shippingCost,
        p_weight_grams: params.weightGrams,
        p_dimensions_cm: params.dimensionsCm,
        p_max_delivery_attempts: params.maxDeliveryAttempts,
        p_provider_shipment_id: params.providerShipmentId ?? null,
        p_provider_order_id: params.providerOrderId ?? null,
        p_notes: params.notes ?? null,
        p_items: params.items && params.items.length > 0 ? params.items : null,
        p_metadata: params.metadata ?? {},
      });

      if (error) {
        mapRpcError(error.message || 'Failed to create shipment');
      }

      const dto = ShipmentMapper.toDTO(data);
      const enriched = await this.findById(dto.id);
      return enriched || dto;
    },

    async transitionStatusAtomically(params: TransitionShipmentStatusParams): Promise<ShipmentDTO> {
      const { data, error } = await supabase.rpc('transition_shipment_status_atomic', {
        p_shipment_id: params.shipmentId,
        p_new_status: params.newStatus,
        p_actor_id: params.actorId,
        p_actor_type: params.actorType,
        p_event_code: params.eventCode,
        p_description: params.description,
        p_location: params.location ?? null,
        p_pickup_scheduled_at: params.pickupScheduledAt ?? null,
        p_pickup_slot: params.pickupSlot ?? null,
        p_pickup_token: params.pickupToken ?? null,
        p_failure_reason: params.failureReason ?? null,
        p_next_retry_at: params.nextRetryAt ?? null,
        p_pod_image_url: params.podImageUrl ?? null,
        p_pod_public_id: params.podPublicId ?? null,
        p_pod_receiver_name: params.podReceiverName ?? null,
        p_pod_notes: params.podNotes ?? null,
        p_metadata: params.metadata ?? {},
      });

      if (error) {
        mapRpcError(error.message || 'Failed to transition shipment status');
      }

      const dto = ShipmentMapper.toDTO(data);
      const enriched = await this.findById(dto.id);
      return enriched || dto;
    },

    async reassignCourier(params: ReassignCourierParams): Promise<ShipmentDTO> {
      const { data: existing, error: fetchErr } = await supabase
        .from('shipments')
        .select('id, status, courier_name, tracking_number')
        .eq('id', params.shipmentId)
        .maybeSingle();

      if (fetchErr) {
        throw new DomainError(`Failed to fetch shipment: ${fetchErr.message}`);
      }
      if (!existing) {
        throw new NotFoundError(`Shipment ${params.shipmentId} not found.`);
      }
      if (existing.status !== 'label_created') {
        throw new ValidationError(
          `Courier can only be reassigned before pickup is scheduled (current status: ${existing.status}).`,
        );
      }

      const { error: updateErr } = await supabase
        .from('shipments')
        .update({
          provider: params.provider,
          courier_code: params.courierCode,
          courier_name: params.courierName,
          service_type: params.serviceType,
          tracking_number: params.trackingNumber,
          tracking_url: params.trackingUrl,
          estimated_delivery_at: params.estimatedDeliveryAt,
          shipping_cost: params.shippingCost,
        })
        .eq('id', params.shipmentId);

      if (updateErr) {
        throw new DomainError(`Failed to reassign courier: ${updateErr.message}`);
      }

      await supabase.from('shipment_events').insert({
        shipment_id: params.shipmentId,
        previous_status: existing.status,
        new_status: existing.status,
        event_code: 'COURIER_REASSIGNED',
        description: params.description,
        actor_id: params.actorId,
        actor_type: params.actorType,
      });

      const updated = await this.findById(params.shipmentId);
      if (!updated) {
        throw new NotFoundError(`Shipment ${params.shipmentId} not found after courier reassignment.`);
      }
      return updated;
    },

    async findById(shipmentId: string): Promise<ShipmentDTO | null> {
      const { data, error } = await supabase
        .from('shipments')
        .select(SHIPMENT_SELECT)
        .eq('id', shipmentId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch shipment: ${error.message}`);
      }
      if (!data) return null;

      const [enriched] = await enrichWithShops([data]);
      return ShipmentMapper.toDTO(enriched);
    },

    async findByTrackingNumber(trackingNumber: string): Promise<ShipmentDTO | null> {
      const { data, error } = await supabase
        .from('shipments')
        .select(SHIPMENT_SELECT)
        .eq('tracking_number', trackingNumber.trim())
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to look up tracking number: ${error.message}`);
      }
      if (!data) return null;

      const [enriched] = await enrichWithShops([data]);
      return ShipmentMapper.toDTO(enriched);
    },

    async findByOrderId(orderId: string): Promise<ShipmentDTO[]> {
      const { data, error } = await supabase
        .from('shipments')
        .select(SHIPMENT_SELECT)
        .eq('order_id', orderId)
        .order('created_at', { ascending: true });

      if (error) {
        throw new DomainError(`Failed to fetch shipments for order: ${error.message}`);
      }

      const enriched = await enrichWithShops(data || []);
      return enriched.map((row) => ShipmentMapper.toDTO(row));
    },

    async findBySellerOrderId(sellerOrderId: string): Promise<ShipmentDTO[]> {
      const { data, error } = await supabase
        .from('shipments')
        .select(SHIPMENT_SELECT)
        .eq('seller_order_id', sellerOrderId)
        .order('created_at', { ascending: true });

      if (error) {
        throw new DomainError(`Failed to fetch shipments for seller order: ${error.message}`);
      }

      const enriched = await enrichWithShops(data || []);
      return enriched.map((row) => ShipmentMapper.toDTO(row));
    },

    async findPaginatedShipments(params: FindSellerShipmentsParams): Promise<PaginatedShipmentsDTO> {
      const offset = (params.page - 1) * params.limit;
      let query = supabase
        .from('shipments')
        .select(SHIPMENT_SELECT, { count: 'exact' });

      if (!params.isAdmin && params.sellerId) {
        query = query.eq('seller_id', params.sellerId);
      }

      if (params.status && params.status !== 'all') {
        if (params.status.includes(',')) {
          const statuses = params.status
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (statuses.length > 0) {
            query = query.in('status', statuses);
          }
        } else {
          query = query.eq('status', params.status.trim());
        }
      }

      if (params.courierCode && params.courierCode !== 'all') {
        query = query.eq('courier_code', params.courierCode.trim().toLowerCase());
      }

      const cleanSearch = params.search ? params.search.trim().replace(/[%_(),]/g, '') : '';
      if (cleanSearch) {
        query = query.or(
          `tracking_number.ilike.%${cleanSearch}%,shipment_number.ilike.%${cleanSearch}%,courier_name.ilike.%${cleanSearch}%`,
        );
      }

      const { data, count, error } = await query
        .order('created_at', { ascending: false })
        .range(offset, offset + params.limit - 1);

      if (error) {
        throw new DomainError(`Failed to list shipments: ${error.message}`);
      }

      const total = count || 0;
      const enriched = await enrichWithShops(data || []);
      return {
        shipments: enriched.map((row) => ShipmentMapper.toDTO(row)),
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      };
    },

    async findOrderOwnerId(orderId: string): Promise<string | null> {
      const { data, error } = await supabase
        .from('orders')
        .select('user_id')
        .eq('id', orderId)
        .maybeSingle();

      if (error || !data) return null;
      return data.user_id || null;
    },

    async findWebhookEvent(
      provider: string,
      providerEventId: string,
    ): Promise<{ id: string; processingStatus: string } | null> {
      const { data, error } = await supabase
        .from('shipment_webhook_events')
        .select('id, processing_status')
        .eq('provider', provider)
        .eq('provider_event_id', providerEventId)
        .maybeSingle();

      if (error || !data) return null;
      return { id: data.id, processingStatus: data.processing_status };
    },

    async saveWebhookEvent(params: RecordWebhookEventParams): Promise<void> {
      await supabase.from('shipment_webhook_events').upsert(
        {
          provider: params.provider,
          provider_event_id: params.providerEventId,
          event_type: params.eventType,
          shipment_id: params.shipmentId ?? null,
          tracking_number: params.trackingNumber ?? null,
          signature_verified: params.signatureVerified,
          processing_status: params.processingStatus,
          payload: params.payload,
          error_message: params.errorMessage ?? null,
          processed_at: params.processingStatus === 'processed' ? new Date().toISOString() : null,
        },
        { onConflict: 'provider,provider_event_id' },
      );
    },
  };
};
