-- ============================================================================
-- DEEDA-MART: PHASE 7 - SHIPPING, COURIER & DELIVERY MANAGEMENT SCHEMA
-- Migration: 001_shipping_schema_and_rpcs.sql
--
-- Features:
--   1. Multi-shipment support per seller_order (and per parent order)
--   2. Partial/split-package item allocation via public.shipment_items
--   3. Courier assignment, AWB tracking numbers, tracking URLs, labels, ETAs
--   4. Pickup scheduling, failed delivery attempt tracking, RTO lifecycle
--   5. Proof of Delivery (Cloudinary pod_image_url + pod_public_id)
--   6. PostgreSQL shipment_events status history & shipment_webhook_events
--   7. Atomic RPCs (create_shipment_atomic, transition_shipment_status_atomic)
--      respecting lock hierarchy (orders -> seller_orders -> shipments)
--   8. Zero-Trust RLS (service_role only)
-- ============================================================================

-- ============================================================================
-- 1. SHIPMENTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shipments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shipment_number TEXT NOT NULL UNIQUE,

    order_id UUID NOT NULL
        REFERENCES public.orders(id) ON DELETE RESTRICT,

    seller_order_id UUID NOT NULL
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,

    shop_id UUID NOT NULL,
    seller_id UUID NOT NULL,

    provider TEXT NOT NULL DEFAULT 'mock'
        CHECK (provider IN ('mock', 'shiprocket', 'nimbuspost', 'manual')),

    provider_shipment_id TEXT,
    provider_order_id TEXT,

    courier_code TEXT NOT NULL
        CHECK (courier_code IN (
            'delhivery',
            'bluedart',
            'dtdc',
            'xpressbees',
            'ecom_express',
            'shadowfax'
        )),

    courier_name TEXT NOT NULL,
    service_type TEXT NOT NULL DEFAULT 'surface'
        CHECK (service_type IN ('surface', 'express', 'same_day')),

    tracking_number TEXT NOT NULL UNIQUE,
    tracking_url TEXT NOT NULL,
    label_url TEXT,

    status TEXT NOT NULL DEFAULT 'label_created'
        CHECK (status IN (
            'label_created',
            'pickup_scheduled',
            'picked_up',
            'in_transit',
            'out_for_delivery',
            'delivery_failed',
            'delivered',
            'rto_initiated',
            'rto_delivered',
            'cancelled'
        )),

    shipping_cost BIGINT NOT NULL DEFAULT 0 CHECK (shipping_cost >= 0),
    weight_grams INTEGER NOT NULL DEFAULT 500 CHECK (weight_grams > 0),
    dimensions_cm JSONB NOT NULL DEFAULT '{"length":20,"width":15,"height":10}'::JSONB,

    is_cod BOOLEAN NOT NULL DEFAULT FALSE,
    cod_amount BIGINT NOT NULL DEFAULT 0 CHECK (cod_amount >= 0),

    pickup_scheduled_at TIMESTAMPTZ,
    pickup_slot TEXT,
    pickup_token TEXT,
    picked_up_at TIMESTAMPTZ,

    estimated_delivery_at TIMESTAMPTZ NOT NULL,
    delivered_at TIMESTAMPTZ,

    delivery_attempts INTEGER NOT NULL DEFAULT 0 CHECK (delivery_attempts >= 0),
    max_delivery_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_delivery_attempts > 0),
    last_failure_reason TEXT,
    next_retry_at TIMESTAMPTZ,

    pod_image_url TEXT,
    pod_public_id TEXT,
    pod_receiver_name TEXT,
    pod_notes TEXT,
    pod_captured_at TIMESTAMPTZ,

    current_location TEXT,
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_shipments_shop_owner
        FOREIGN KEY (shop_id, seller_id)
        REFERENCES public.shops(id, owner_id)
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_shipments_order_id
    ON public.shipments(order_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shipments_seller_order_id
    ON public.shipments(seller_order_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shipments_seller_status
    ON public.shipments(seller_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shipments_courier_status
    ON public.shipments(courier_code, status);

DROP TRIGGER IF EXISTS trg_shipments_updated_at ON public.shipments;
CREATE TRIGGER trg_shipments_updated_at
    BEFORE UPDATE ON public.shipments
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 2. SHIPMENT ITEMS TABLE (Enables multiple split shipments per seller_order)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shipment_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    shipment_id UUID NOT NULL
        REFERENCES public.shipments(id) ON DELETE CASCADE,

    order_item_id UUID NOT NULL
        REFERENCES public.order_items(id) ON DELETE RESTRICT,

    product_id UUID
        REFERENCES public.products(id) ON DELETE SET NULL,

    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_shipment_items_shipment_order_item
        UNIQUE (shipment_id, order_item_id)
);

CREATE INDEX IF NOT EXISTS idx_shipment_items_shipment_id
    ON public.shipment_items(shipment_id);

CREATE INDEX IF NOT EXISTS idx_shipment_items_order_item_id
    ON public.shipment_items(order_item_id);


-- ============================================================================
-- 3. SHIPMENT EVENTS TABLE (PostgreSQL Status & Tracking History)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shipment_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    shipment_id UUID NOT NULL
        REFERENCES public.shipments(id) ON DELETE CASCADE,

    previous_status TEXT,
    new_status TEXT NOT NULL,
    event_code TEXT NOT NULL,

    location TEXT,
    description TEXT NOT NULL,

    actor_id UUID
        REFERENCES public.users(id) ON DELETE SET NULL,

    actor_type TEXT NOT NULL DEFAULT 'system'
        CHECK (actor_type IN ('seller', 'admin', 'courier', 'webhook', 'system')),

    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipment_events_shipment_occurred
    ON public.shipment_events(shipment_id, occurred_at DESC);


-- ============================================================================
-- 4. SHIPMENT WEBHOOK EVENTS TABLE (Future Courier Webhook Idempotency)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shipment_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    provider TEXT NOT NULL,
    provider_event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,

    shipment_id UUID
        REFERENCES public.shipments(id) ON DELETE SET NULL,

    tracking_number TEXT,
    signature_verified BOOLEAN NOT NULL DEFAULT FALSE,

    processing_status TEXT NOT NULL DEFAULT 'received'
        CHECK (processing_status IN ('received', 'processing', 'processed', 'failed', 'ignored')),

    payload JSONB NOT NULL,
    error_message TEXT,

    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_shipment_webhook_provider_event
        UNIQUE (provider, provider_event_id)
);

CREATE INDEX IF NOT EXISTS idx_shipment_webhook_events_shipment
    ON public.shipment_webhook_events(shipment_id);

CREATE INDEX IF NOT EXISTS idx_shipment_webhook_events_tracking
    ON public.shipment_webhook_events(tracking_number);


-- ============================================================================
-- 5. ZERO-TRUST ROW LEVEL SECURITY & SERVICE_ROLE GRANTS
-- ============================================================================
ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.shipments,
    public.shipment_items,
    public.shipment_events,
    public.shipment_webhook_events
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.shipments,
    public.shipment_items,
    public.shipment_events,
    public.shipment_webhook_events
TO service_role;


-- ============================================================================
-- 6. INTERNAL HELPER: RECONCILE SELLER_ORDER & PARENT ORDER FROM SHIPMENTS
-- ============================================================================
CREATE OR REPLACE FUNCTION public._reconcile_orders_from_shipments(
    p_seller_order_id UUID,
    p_actor_id UUID,
    p_reason TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_so RECORD;
    v_parent RECORD;
    v_now TIMESTAMPTZ := NOW();

    v_ordered_qty BIGINT := 0;
    v_allocated_qty BIGINT := 0;
    v_dispatched_qty BIGINT := 0;
    v_delivered_qty BIGINT := 0;
    v_rto_delivered_qty BIGINT := 0;
    v_active_shipments INTEGER := 0;
    v_delivered_shipments INTEGER := 0;

    v_target_so_status TEXT;
    v_new_parent_status TEXT;

    v_total_so INTEGER;
    v_delivered_so INTEGER;
    v_shipped_so INTEGER;
    v_cancelled_or_rejected_so INTEGER;
    v_processing_so INTEGER;
    v_placed_or_accepted_so INTEGER;
    v_pending_so INTEGER;
    v_returned_so INTEGER;
BEGIN
    SELECT * INTO v_so
    FROM public.seller_orders
    WHERE id = p_seller_order_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT * INTO v_parent
    FROM public.orders
    WHERE id = v_so.order_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF v_so.status IN ('cancelled', 'rejected', 'returned', 'payment_failed') THEN
        RETURN;
    END IF;

    SELECT COALESCE(SUM(oi.quantity), 0)
    INTO v_ordered_qty
    FROM public.order_items oi
    WHERE oi.seller_order_id = p_seller_order_id;

    SELECT
        COUNT(*) FILTER (WHERE s.status <> 'cancelled'),
        COUNT(*) FILTER (WHERE s.status = 'delivered')
    INTO v_active_shipments, v_delivered_shipments
    FROM public.shipments s
    WHERE s.seller_order_id = p_seller_order_id;

    SELECT
        COALESCE(SUM(si.quantity) FILTER (WHERE s.status <> 'cancelled'), 0),
        COALESCE(SUM(si.quantity) FILTER (WHERE s.status IN ('picked_up', 'in_transit', 'out_for_delivery', 'delivery_failed', 'delivered')), 0),
        COALESCE(SUM(si.quantity) FILTER (WHERE s.status = 'delivered'), 0),
        COALESCE(SUM(si.quantity) FILTER (WHERE s.status = 'rto_delivered'), 0)
    INTO v_allocated_qty, v_dispatched_qty, v_delivered_qty, v_rto_delivered_qty
    FROM public.shipment_items si
    JOIN public.shipments s ON s.id = si.shipment_id
    WHERE s.seller_order_id = p_seller_order_id;

    v_target_so_status := v_so.status;

    IF v_active_shipments > 0 THEN
        IF v_delivered_qty >= v_ordered_qty AND v_ordered_qty > 0 AND v_delivered_shipments = v_active_shipments THEN
            v_target_so_status := 'delivered';
        ELSIF v_rto_delivered_qty >= v_ordered_qty AND v_ordered_qty > 0 THEN
            v_target_so_status := 'returned';
        ELSIF v_dispatched_qty >= v_ordered_qty AND v_ordered_qty > 0 AND v_so.status IN ('accepted', 'processing', 'packed', 'ready_for_pickup') THEN
            v_target_so_status := 'shipped';
        ELSIF v_allocated_qty > 0 AND v_so.status IN ('accepted', 'processing', 'packed') THEN
            v_target_so_status := 'ready_for_pickup';
        END IF;
    END IF;

    IF v_target_so_status IS DISTINCT FROM v_so.status THEN
        UPDATE public.seller_orders
        SET status = v_target_so_status,
            packed_at = CASE WHEN v_target_so_status IN ('ready_for_pickup', 'shipped', 'delivered') THEN COALESCE(packed_at, v_now) ELSE packed_at END,
            ready_for_pickup_at = CASE WHEN v_target_so_status IN ('ready_for_pickup', 'shipped', 'delivered') THEN COALESCE(ready_for_pickup_at, v_now) ELSE ready_for_pickup_at END,
            shipped_at = CASE WHEN v_target_so_status IN ('shipped', 'delivered') THEN COALESCE(shipped_at, v_now) ELSE shipped_at END,
            delivered_at = CASE WHEN v_target_so_status = 'delivered' THEN COALESCE(delivered_at, v_now) ELSE delivered_at END,
            updated_at = v_now
        WHERE id = p_seller_order_id;

        INSERT INTO public.order_status_history (
            seller_order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            p_seller_order_id,
            v_so.status,
            v_target_so_status,
            p_actor_id,
            COALESCE(NULLIF(TRIM(p_reason), ''), 'Reconciled from shipment update')
        );
    END IF;

    -- Reconcile Parent Order status identically to update_seller_order_status_atomic
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE status = 'delivered'),
        COUNT(*) FILTER (WHERE status = 'shipped'),
        COUNT(*) FILTER (WHERE status IN ('cancelled', 'rejected')),
        COUNT(*) FILTER (WHERE status IN ('processing', 'packed', 'ready_for_pickup')),
        COUNT(*) FILTER (WHERE status IN ('placed', 'accepted')),
        COUNT(*) FILTER (WHERE status = 'pending'),
        COUNT(*) FILTER (WHERE status = 'returned')
    INTO
        v_total_so, v_delivered_so, v_shipped_so, v_cancelled_or_rejected_so,
        v_processing_so, v_placed_or_accepted_so, v_pending_so, v_returned_so
    FROM public.seller_orders
    WHERE order_id = v_so.order_id;

    IF v_cancelled_or_rejected_so = v_total_so THEN
        v_new_parent_status := 'cancelled';
    ELSIF v_returned_so = v_total_so THEN
        v_new_parent_status := 'returned';
    ELSIF (v_returned_so + v_cancelled_or_rejected_so) = v_total_so AND v_returned_so > 0 THEN
        v_new_parent_status := 'partially_returned';
    ELSIF v_delivered_so = v_total_so THEN
        v_new_parent_status := 'delivered';
    ELSIF (v_delivered_so + v_cancelled_or_rejected_so) = v_total_so AND v_delivered_so > 0 THEN
        v_new_parent_status := 'partially_delivered';
    ELSIF v_returned_so > 0 THEN
        v_new_parent_status := 'partially_returned';
    ELSIF (v_shipped_so + v_delivered_so) = (v_total_so - v_cancelled_or_rejected_so) AND (v_shipped_so + v_delivered_so) > 0 THEN
        IF v_delivered_so > 0 THEN v_new_parent_status := 'partially_delivered'; ELSE v_new_parent_status := 'shipped'; END IF;
    ELSIF v_shipped_so > 0 OR v_delivered_so > 0 THEN
        v_new_parent_status := 'partially_shipped';
    ELSIF (v_processing_so + v_cancelled_or_rejected_so) = v_total_so AND v_processing_so > 0 THEN
        v_new_parent_status := 'processing';
    ELSIF (v_placed_or_accepted_so + v_cancelled_or_rejected_so) = v_total_so AND v_placed_or_accepted_so > 0 THEN
        v_new_parent_status := 'placed';
    ELSIF v_cancelled_or_rejected_so > 0 AND (v_processing_so > 0 OR v_placed_or_accepted_so > 0 OR v_pending_so > 0) THEN
        v_new_parent_status := 'partially_cancelled';
    ELSIF v_processing_so > 0 THEN
        v_new_parent_status := 'processing';
    ELSIF v_placed_or_accepted_so > 0 THEN
        v_new_parent_status := 'placed';
    ELSE
        v_new_parent_status := v_parent.status;
    END IF;

    IF v_new_parent_status IS DISTINCT FROM v_parent.status THEN
        UPDATE public.orders
        SET status = v_new_parent_status,
            updated_at = v_now
        WHERE id = v_so.order_id;

        INSERT INTO public.order_status_history (
            order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            v_so.order_id,
            v_parent.status,
            v_new_parent_status,
            p_actor_id,
            'Status automatically reconciled from shipment update'
        );
    END IF;
END;
$$;


-- ============================================================================
-- 7. ATOMIC RPC: CREATE SHIPMENT (Full or Split-Item Multi-Shipment)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_shipment_atomic(
    p_seller_order_id UUID,
    p_user_id UUID,
    p_user_role TEXT,
    p_provider TEXT,
    p_courier_code TEXT,
    p_courier_name TEXT,
    p_service_type TEXT,
    p_tracking_number TEXT,
    p_tracking_url TEXT,
    p_estimated_delivery_at TIMESTAMPTZ,
    p_shipping_cost BIGINT DEFAULT 0,
    p_weight_grams INTEGER DEFAULT 500,
    p_dimensions_cm JSONB DEFAULT '{"length":20,"width":15,"height":10}'::JSONB,
    p_max_delivery_attempts INTEGER DEFAULT 3,
    p_provider_shipment_id TEXT DEFAULT NULL,
    p_provider_order_id TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_items JSONB DEFAULT NULL,
    p_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order_id UUID;
    v_parent RECORD;
    v_so RECORD;
    v_oi RECORD;
    v_req_item RECORD;

    v_now TIMESTAMPTZ := NOW();
    v_shipment_id UUID;
    v_shipment_number TEXT;
    v_is_cod BOOLEAN := FALSE;
    v_cod_amount BIGINT := 0;

    v_allocated_qty INTEGER;
    v_remaining_qty INTEGER;
    v_requested_qty INTEGER;
    v_added_items_count INTEGER := 0;
    v_existing_active_shipments INTEGER := 0;
    v_event_desc TEXT;
    v_result JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    -- 1. Resolve parent order_id via snapshot read
    SELECT order_id INTO v_order_id
    FROM public.seller_orders
    WHERE id = p_seller_order_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller order % does not exist.', p_seller_order_id;
    END IF;

    -- 2. Lock hierarchy: orders -> seller_orders
    SELECT * INTO v_parent
    FROM public.orders
    WHERE id = v_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Parent order % does not exist.', v_order_id;
    END IF;

    SELECT * INTO v_so
    FROM public.seller_orders
    WHERE id = p_seller_order_id
    FOR UPDATE;

    -- 3. Authorization check
    IF p_user_role <> 'admin' AND v_so.seller_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to create a shipment for this seller order.';
    END IF;

    -- 4. Payment & order state gates
    IF v_so.status IN ('pending', 'payment_failed', 'cancelled', 'rejected', 'returned', 'delivered') THEN
        RAISE EXCEPTION 'INVALID_ORDER_STATUS: Cannot create shipment when seller order status is %.', v_so.status;
    END IF;

    IF v_parent.status IN ('pending_payment', 'payment_failed') THEN
        RAISE EXCEPTION 'PAYMENT_REQUIRED: Unpaid or payment-failed orders cannot be shipped.';
    END IF;

    IF v_parent.payment_method IS DISTINCT FROM 'cod' AND v_parent.payment_status <> 'paid' THEN
        RAISE EXCEPTION 'PAYMENT_REQUIRED: Online payment order is not settled (payment_status=%).', v_parent.payment_status;
    END IF;

    -- 5. Compute COD flag & amount (only assign COD collection on first active shipment if split)
    SELECT COUNT(*) INTO v_existing_active_shipments
    FROM public.shipments
    WHERE seller_order_id = p_seller_order_id
      AND status <> 'cancelled';

    IF v_parent.payment_method = 'cod' AND v_parent.payment_status <> 'paid' AND v_existing_active_shipments = 0 THEN
        v_is_cod := TRUE;
        v_cod_amount := v_so.total_amount;
    END IF;

    v_shipment_number := 'SHP-' || TO_CHAR(v_now, 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    INSERT INTO public.shipments (
        shipment_number,
        order_id,
        seller_order_id,
        shop_id,
        seller_id,
        provider,
        provider_shipment_id,
        provider_order_id,
        courier_code,
        courier_name,
        service_type,
        tracking_number,
        tracking_url,
        status,
        shipping_cost,
        weight_grams,
        dimensions_cm,
        is_cod,
        cod_amount,
        estimated_delivery_at,
        max_delivery_attempts,
        current_location,
        notes,
        metadata
    ) VALUES (
        v_shipment_number,
        v_parent.id,
        v_so.id,
        v_so.shop_id,
        v_so.seller_id,
        COALESCE(NULLIF(TRIM(p_provider), ''), 'mock'),
        p_provider_shipment_id,
        p_provider_order_id,
        p_courier_code,
        p_courier_name,
        COALESCE(NULLIF(TRIM(p_service_type), ''), 'surface'),
        p_tracking_number,
        p_tracking_url,
        'label_created',
        GREATEST(0, COALESCE(p_shipping_cost, 0)),
        GREATEST(1, COALESCE(p_weight_grams, 500)),
        COALESCE(p_dimensions_cm, '{"length":20,"width":15,"height":10}'::JSONB),
        v_is_cod,
        v_cod_amount,
        p_estimated_delivery_at,
        GREATEST(1, COALESCE(p_max_delivery_attempts, 3)),
        v_so.shop_name_snapshot,
        NULLIF(TRIM(p_notes), ''),
        COALESCE(p_metadata, '{}'::JSONB)
    )
    RETURNING id INTO v_shipment_id;

    UPDATE public.shipments
    SET label_url = '/api/shipments/' || v_shipment_id::TEXT || '/label'
    WHERE id = v_shipment_id;

    -- 6. Allocate items (either explicit split array or all remaining unallocated items)
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        FOR v_oi IN
            SELECT oi.*
            FROM public.order_items oi
            WHERE oi.seller_order_id = p_seller_order_id
            ORDER BY oi.id ASC
            FOR UPDATE
        LOOP
            SELECT COALESCE(SUM(si.quantity), 0)
            INTO v_allocated_qty
            FROM public.shipment_items si
            JOIN public.shipments s ON s.id = si.shipment_id
            WHERE si.order_item_id = v_oi.id
              AND s.status <> 'cancelled';

            v_remaining_qty := v_oi.quantity - v_allocated_qty;
            IF v_remaining_qty > 0 THEN
                INSERT INTO public.shipment_items (
                    shipment_id, order_item_id, product_id, product_name, quantity
                ) VALUES (
                    v_shipment_id, v_oi.id, v_oi.product_id, v_oi.product_name, v_remaining_qty
                );
                v_added_items_count := v_added_items_count + 1;
            END IF;
        END LOOP;
    ELSE
        FOR v_req_item IN
            SELECT
                (elem->>'orderItemId')::UUID AS order_item_id,
                (elem->>'quantity')::INTEGER AS quantity
            FROM jsonb_array_elements(p_items) AS elem
        LOOP
            IF v_req_item.order_item_id IS NULL OR v_req_item.quantity IS NULL OR v_req_item.quantity <= 0 THEN
                RAISE EXCEPTION 'INVALID_SHIPMENT_ITEMS: Each shipment item requires a valid orderItemId and positive quantity.';
            END IF;

            SELECT oi.* INTO v_oi
            FROM public.order_items oi
            WHERE oi.id = v_req_item.order_item_id
              AND oi.seller_order_id = p_seller_order_id
            FOR UPDATE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'INVALID_SHIPMENT_ITEMS: Order item % does not belong to seller order %.',
                    v_req_item.order_item_id, p_seller_order_id;
            END IF;

            SELECT COALESCE(SUM(si.quantity), 0)
            INTO v_allocated_qty
            FROM public.shipment_items si
            JOIN public.shipments s ON s.id = si.shipment_id
            WHERE si.order_item_id = v_oi.id
              AND s.status <> 'cancelled';

            v_remaining_qty := v_oi.quantity - v_allocated_qty;
            v_requested_qty := v_req_item.quantity;

            IF v_requested_qty > v_remaining_qty THEN
                RAISE EXCEPTION 'OVER_ALLOCATED_ITEM: Product "%" only has % unshipped unit(s) remaining (requested %).',
                    v_oi.product_name, v_remaining_qty, v_requested_qty;
            END IF;

            INSERT INTO public.shipment_items (
                shipment_id, order_item_id, product_id, product_name, quantity
            ) VALUES (
                v_shipment_id, v_oi.id, v_oi.product_id, v_oi.product_name, v_requested_qty
            )
            ON CONFLICT (shipment_id, order_item_id)
            DO UPDATE SET quantity = public.shipment_items.quantity + EXCLUDED.quantity;

            v_added_items_count := v_added_items_count + 1;
        END LOOP;
    END IF;

    IF v_added_items_count = 0 THEN
        RAISE EXCEPTION 'NO_UNSHIPPED_ITEMS: All items in this seller order are already assigned to active shipments.';
    END IF;

    -- 7. Record initial shipment event
    v_event_desc := 'Shipment created and shipping label generated for ' || p_courier_name || ' (AWB: ' || p_tracking_number || ')';
    INSERT INTO public.shipment_events (
        shipment_id,
        previous_status,
        new_status,
        event_code,
        location,
        description,
        actor_id,
        actor_type,
        occurred_at
    ) VALUES (
        v_shipment_id,
        NULL,
        'label_created',
        'LABEL_GENERATED',
        v_so.shop_name_snapshot,
        v_event_desc,
        p_user_id,
        CASE WHEN p_user_role = 'admin' THEN 'admin' ELSE 'seller' END,
        v_now
    );

    -- Sync expected_delivery_at on seller_order and reconcile status
    UPDATE public.seller_orders
    SET expected_delivery_at = p_estimated_delivery_at,
        updated_at = v_now
    WHERE id = p_seller_order_id;

    PERFORM public._reconcile_orders_from_shipments(
        p_seller_order_id,
        p_user_id,
        'Shipment ' || v_shipment_number || ' created (' || p_courier_name || ')'
    );

    -- 8. Return hydrated JSON
    SELECT jsonb_build_object(
        'id', s.id,
        'shipmentNumber', s.shipment_number,
        'orderId', s.order_id,
        'orderNumber', v_parent.order_number,
        'sellerOrderId', s.seller_order_id,
        'sellerOrderNumber', v_so.seller_order_number,
        'shopId', s.shop_id,
        'sellerId', s.seller_id,
        'shopName', v_so.shop_name_snapshot,
        'provider', s.provider,
        'providerShipmentId', s.provider_shipment_id,
        'providerOrderId', s.provider_order_id,
        'courierCode', s.courier_code,
        'courierName', s.courier_name,
        'serviceType', s.service_type,
        'trackingNumber', s.tracking_number,
        'trackingUrl', s.tracking_url,
        'labelUrl', s.label_url,
        'status', s.status,
        'shippingCost', s.shipping_cost,
        'weightGrams', s.weight_grams,
        'dimensionsCm', s.dimensions_cm,
        'isCod', s.is_cod,
        'codAmount', s.cod_amount,
        'pickupScheduledAt', s.pickup_scheduled_at,
        'pickupSlot', s.pickup_slot,
        'pickupToken', s.pickup_token,
        'pickedUpAt', s.picked_up_at,
        'estimatedDeliveryAt', s.estimated_delivery_at,
        'deliveredAt', s.delivered_at,
        'deliveryAttempts', s.delivery_attempts,
        'maxDeliveryAttempts', s.max_delivery_attempts,
        'lastFailureReason', s.last_failure_reason,
        'nextRetryAt', s.next_retry_at,
        'podImageUrl', s.pod_image_url,
        'podPublicId', s.pod_public_id,
        'podReceiverName', s.pod_receiver_name,
        'podNotes', s.pod_notes,
        'podCapturedAt', s.pod_captured_at,
        'currentLocation', s.current_location,
        'notes', s.notes,
        'customerName', v_parent.customer_name,
        'shippingAddressSnapshot', v_parent.shipping_address_snapshot,
        'items', (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'id', si.id,
                    'orderItemId', si.order_item_id,
                    'productId', si.product_id,
                    'productName', si.product_name,
                    'quantity', si.quantity
                )
                ORDER BY si.id ASC
            ), '[]'::JSONB)
            FROM public.shipment_items si
            WHERE si.shipment_id = s.id
        ),
        'events', (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'id', se.id,
                    'shipmentId', se.shipment_id,
                    'previousStatus', se.previous_status,
                    'newStatus', se.new_status,
                    'eventCode', se.event_code,
                    'location', se.location,
                    'description', se.description,
                    'actorId', se.actor_id,
                    'actorType', se.actor_type,
                    'occurredAt', se.occurred_at,
                    'createdAt', se.created_at
                )
                ORDER BY se.occurred_at DESC, se.created_at DESC
            ), '[]'::JSONB)
            FROM public.shipment_events se
            WHERE se.shipment_id = s.id
        ),
        'createdAt', s.created_at,
        'updatedAt', s.updated_at
    ) INTO v_result
    FROM public.shipments s
    WHERE s.id = v_shipment_id;

    RETURN v_result;
END;
$$;


-- ============================================================================
-- 8. ATOMIC RPC: TRANSITION SHIPMENT STATUS (Pickup, Transit, Fail, POD Deliver)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.transition_shipment_status_atomic(
    p_shipment_id UUID,
    p_new_status TEXT,
    p_actor_id UUID,
    p_actor_type TEXT,
    p_event_code TEXT,
    p_description TEXT,
    p_location TEXT DEFAULT NULL,
    p_pickup_scheduled_at TIMESTAMPTZ DEFAULT NULL,
    p_pickup_slot TEXT DEFAULT NULL,
    p_pickup_token TEXT DEFAULT NULL,
    p_failure_reason TEXT DEFAULT NULL,
    p_next_retry_at TIMESTAMPTZ DEFAULT NULL,
    p_pod_image_url TEXT DEFAULT NULL,
    p_pod_public_id TEXT DEFAULT NULL,
    p_pod_receiver_name TEXT DEFAULT NULL,
    p_pod_notes TEXT DEFAULT NULL,
    p_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order_id UUID;
    v_seller_order_id UUID;
    v_parent RECORD;
    v_so RECORD;
    v_shp RECORD;

    v_now TIMESTAMPTZ := NOW();
    v_is_valid BOOLEAN := FALSE;
    v_effective_status TEXT := p_new_status;
    v_effective_code TEXT := p_event_code;
    v_effective_desc TEXT := p_description;
    v_new_attempts INTEGER;
    v_result JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT order_id, seller_order_id
    INTO v_order_id, v_seller_order_id
    FROM public.shipments
    WHERE id = p_shipment_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SHIPMENT_NOT_FOUND: Shipment % does not exist.', p_shipment_id;
    END IF;

    -- Lock hierarchy: orders -> seller_orders -> shipments
    SELECT * INTO v_parent FROM public.orders WHERE id = v_order_id FOR UPDATE;
    SELECT * INTO v_so FROM public.seller_orders WHERE id = v_seller_order_id FOR UPDATE;
    SELECT * INTO v_shp FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;

    -- Terminal states cannot transition
    IF v_shp.status IN ('delivered', 'rto_delivered', 'cancelled') THEN
        RAISE EXCEPTION 'INVALID_SHIPMENT_TRANSITION: Shipment % is in terminal state %.', p_shipment_id, v_shp.status;
    END IF;

    -- Validate transition matrix
    CASE v_shp.status
        WHEN 'label_created' THEN
            v_is_valid := (p_new_status IN ('pickup_scheduled', 'picked_up', 'cancelled'));
        WHEN 'pickup_scheduled' THEN
            v_is_valid := (p_new_status IN ('picked_up', 'cancelled'));
        WHEN 'picked_up' THEN
            v_is_valid := (p_new_status IN ('in_transit', 'out_for_delivery', 'rto_initiated'));
        WHEN 'in_transit' THEN
            v_is_valid := (p_new_status IN ('in_transit', 'out_for_delivery', 'rto_initiated'));
        WHEN 'out_for_delivery' THEN
            v_is_valid := (p_new_status IN ('delivered', 'delivery_failed', 'rto_initiated'));
        WHEN 'delivery_failed' THEN
            v_is_valid := (p_new_status IN ('out_for_delivery', 'delivered', 'rto_initiated'));
        WHEN 'rto_initiated' THEN
            v_is_valid := (p_new_status = 'rto_delivered');
        ELSE
            v_is_valid := FALSE;
    END CASE;

    IF NOT v_is_valid THEN
        RAISE EXCEPTION 'INVALID_SHIPMENT_TRANSITION: Cannot transition shipment from % to %.',
            v_shp.status, p_new_status;
    END IF;

    v_new_attempts := v_shp.delivery_attempts;
    IF p_new_status = 'delivery_failed' THEN
        v_new_attempts := v_shp.delivery_attempts + 1;
        IF v_new_attempts >= v_shp.max_delivery_attempts THEN
            v_effective_status := 'rto_initiated';
            v_effective_code := 'RTO_MAX_ATTEMPTS';
            v_effective_desc := COALESCE(NULLIF(TRIM(p_description), ''), 'Failed delivery attempt #' || v_new_attempts)
                || ' — Max attempts (' || v_shp.max_delivery_attempts || ') reached; Return to Origin (RTO) initiated.';
        END IF;
    END IF;

    UPDATE public.shipments
    SET status = v_effective_status,
        current_location = COALESCE(NULLIF(TRIM(p_location), ''), current_location),
        pickup_scheduled_at = CASE WHEN v_effective_status = 'pickup_scheduled' THEN COALESCE(p_pickup_scheduled_at, pickup_scheduled_at, v_now) ELSE pickup_scheduled_at END,
        pickup_slot = CASE WHEN v_effective_status = 'pickup_scheduled' THEN COALESCE(NULLIF(TRIM(p_pickup_slot), ''), pickup_slot) ELSE pickup_slot END,
        pickup_token = CASE WHEN v_effective_status = 'pickup_scheduled' THEN COALESCE(NULLIF(TRIM(p_pickup_token), ''), pickup_token) ELSE pickup_token END,
        picked_up_at = CASE WHEN v_effective_status = 'picked_up' THEN COALESCE(picked_up_at, v_now) ELSE picked_up_at END,
        delivered_at = CASE WHEN v_effective_status = 'delivered' THEN COALESCE(delivered_at, v_now) ELSE delivered_at END,
        delivery_attempts = v_new_attempts,
        last_failure_reason = CASE WHEN p_new_status = 'delivery_failed' THEN COALESCE(NULLIF(TRIM(p_failure_reason), ''), last_failure_reason) ELSE last_failure_reason END,
        next_retry_at = CASE
            WHEN v_effective_status = 'delivery_failed' THEN p_next_retry_at
            WHEN v_effective_status IN ('out_for_delivery', 'delivered', 'rto_initiated') THEN NULL
            ELSE next_retry_at
        END,
        pod_image_url = CASE WHEN v_effective_status = 'delivered' THEN COALESCE(NULLIF(TRIM(p_pod_image_url), ''), pod_image_url) ELSE pod_image_url END,
        pod_public_id = CASE WHEN v_effective_status = 'delivered' THEN COALESCE(NULLIF(TRIM(p_pod_public_id), ''), pod_public_id) ELSE pod_public_id END,
        pod_receiver_name = CASE WHEN v_effective_status = 'delivered' THEN COALESCE(NULLIF(TRIM(p_pod_receiver_name), ''), pod_receiver_name) ELSE pod_receiver_name END,
        pod_notes = CASE WHEN v_effective_status = 'delivered' THEN COALESCE(NULLIF(TRIM(p_pod_notes), ''), pod_notes) ELSE pod_notes END,
        pod_captured_at = CASE WHEN v_effective_status = 'delivered' AND (p_pod_image_url IS NOT NULL OR p_pod_receiver_name IS NOT NULL) THEN COALESCE(pod_captured_at, v_now) ELSE pod_captured_at END,
        updated_at = v_now
    WHERE id = p_shipment_id;

    INSERT INTO public.shipment_events (
        shipment_id,
        previous_status,
        new_status,
        event_code,
        location,
        description,
        actor_id,
        actor_type,
        occurred_at,
        metadata
    ) VALUES (
        p_shipment_id,
        v_shp.status,
        v_effective_status,
        v_effective_code,
        COALESCE(NULLIF(TRIM(p_location), ''), v_shp.current_location),
        v_effective_desc,
        p_actor_id,
        COALESCE(NULLIF(TRIM(p_actor_type), ''), 'system'),
        v_now,
        COALESCE(p_metadata, '{}'::JSONB)
    );

    -- If COD was paid on delivery, reflect payment status for COD parent order when all seller orders delivered
    IF v_effective_status = 'delivered' AND v_shp.is_cod AND v_parent.payment_method = 'cod' AND v_parent.payment_status = 'unpaid' THEN
        -- Reconcile first, then if parent becomes delivered, mark COD paid
        PERFORM public._reconcile_orders_from_shipments(
            v_seller_order_id,
            p_actor_id,
            'Shipment ' || v_shp.shipment_number || ' delivered'
        );

        SELECT status INTO v_parent.status FROM public.orders WHERE id = v_order_id;
        IF v_parent.status = 'delivered' THEN
            UPDATE public.orders
            SET payment_status = 'paid',
                updated_at = v_now
            WHERE id = v_order_id;
        END IF;
    ELSE
        PERFORM public._reconcile_orders_from_shipments(
            v_seller_order_id,
            p_actor_id,
            'Shipment ' || v_shp.shipment_number || ' updated to ' || v_effective_status
        );
    END IF;

    SELECT jsonb_build_object(
        'id', s.id,
        'shipmentNumber', s.shipment_number,
        'orderId', s.order_id,
        'orderNumber', v_parent.order_number,
        'sellerOrderId', s.seller_order_id,
        'sellerOrderNumber', v_so.seller_order_number,
        'shopId', s.shop_id,
        'sellerId', s.seller_id,
        'shopName', v_so.shop_name_snapshot,
        'provider', s.provider,
        'providerShipmentId', s.provider_shipment_id,
        'providerOrderId', s.provider_order_id,
        'courierCode', s.courier_code,
        'courierName', s.courier_name,
        'serviceType', s.service_type,
        'trackingNumber', s.tracking_number,
        'trackingUrl', s.tracking_url,
        'labelUrl', s.label_url,
        'status', s.status,
        'shippingCost', s.shipping_cost,
        'weightGrams', s.weight_grams,
        'dimensionsCm', s.dimensions_cm,
        'isCod', s.is_cod,
        'codAmount', s.cod_amount,
        'pickupScheduledAt', s.pickup_scheduled_at,
        'pickupSlot', s.pickup_slot,
        'pickupToken', s.pickup_token,
        'pickedUpAt', s.picked_up_at,
        'estimatedDeliveryAt', s.estimated_delivery_at,
        'deliveredAt', s.delivered_at,
        'deliveryAttempts', s.delivery_attempts,
        'maxDeliveryAttempts', s.max_delivery_attempts,
        'lastFailureReason', s.last_failure_reason,
        'nextRetryAt', s.next_retry_at,
        'podImageUrl', s.pod_image_url,
        'podPublicId', s.pod_public_id,
        'podReceiverName', s.pod_receiver_name,
        'podNotes', s.pod_notes,
        'podCapturedAt', s.pod_captured_at,
        'currentLocation', s.current_location,
        'notes', s.notes,
        'customerName', v_parent.customer_name,
        'shippingAddressSnapshot', v_parent.shipping_address_snapshot,
        'items', (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'id', si.id,
                    'orderItemId', si.order_item_id,
                    'productId', si.product_id,
                    'productName', si.product_name,
                    'quantity', si.quantity
                )
                ORDER BY si.id ASC
            ), '[]'::JSONB)
            FROM public.shipment_items si
            WHERE si.shipment_id = s.id
        ),
        'events', (
            SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                    'id', se.id,
                    'shipmentId', se.shipment_id,
                    'previousStatus', se.previous_status,
                    'newStatus', se.new_status,
                    'eventCode', se.event_code,
                    'location', se.location,
                    'description', se.description,
                    'actorId', se.actor_id,
                    'actorType', se.actor_type,
                    'occurredAt', se.occurred_at,
                    'createdAt', se.created_at
                )
                ORDER BY se.occurred_at DESC, se.created_at DESC
            ), '[]'::JSONB)
            FROM public.shipment_events se
            WHERE se.shipment_id = s.id
        ),
        'createdAt', s.created_at,
        'updatedAt', s.updated_at
    ) INTO v_result
    FROM public.shipments s
    WHERE s.id = p_shipment_id;

    RETURN v_result;
END;
$$;


-- ============================================================================
-- 9. GRANT EXECUTE ONLY TO SERVICE_ROLE
-- ============================================================================
REVOKE ALL ON FUNCTION public._reconcile_orders_from_shipments(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._reconcile_orders_from_shipments(UUID, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.create_shipment_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, BIGINT, INTEGER, JSONB, INTEGER, TEXT, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_shipment_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, BIGINT, INTEGER, JSONB, INTEGER, TEXT, TEXT, TEXT, JSONB, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.transition_shipment_status_atomic(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_shipment_status_atomic(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;
