-- ============================================================================
-- DEEDA-MART: PHASE 3 - SHOPKEEPER ORDER MANAGEMENT WORKFLOW EXPANSION
-- Migration: 005_seller_order_workflow_expansion.sql
--
-- Features:
--   1. Expands seller_orders status constraint:
--      pending -> confirmed/accepted -> processing -> packed -> ready_for_pickup -> shipped -> delivered
--      Plus terminal states: rejected, cancelled, returned
--   2. Adds rejection_reason and granular fulfillment milestone timestamps
--   3. Adds performant shopkeeper dashboard indexes (seller_id, status, created_at)
--   4. Updates cancel_order_atomic & update_seller_order_status_atomic preserving
--      all WP-01 lock hierarchies, timeout bounds, multi-restriction restocking,
--      and universal transition enforcement (no admin bypass).
-- ============================================================================

-- 1. SAFELY REPLACE CHECK CONSTRAINT ON public.seller_orders(status)
DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.seller_orders'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE public.seller_orders DROP CONSTRAINT IF EXISTS %I', v_con.conname);
    END LOOP;
END $$;

ALTER TABLE public.seller_orders ADD CONSTRAINT seller_orders_status_check
    CHECK (status IN (
        'pending',
        'confirmed',
        'accepted',
        'processing',
        'packed',
        'ready_for_pickup',
        'shipped',
        'delivered',
        'rejected',
        'cancelled',
        'returned'
    ));

-- 2. ADD REJECTION REASON & FULFILLMENT TIMESTAMPS TO public.seller_orders
ALTER TABLE public.seller_orders ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE public.seller_orders ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
ALTER TABLE public.seller_orders ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ;
ALTER TABLE public.seller_orders ADD COLUMN IF NOT EXISTS ready_for_pickup_at TIMESTAMPTZ;
ALTER TABLE public.seller_orders ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

-- 3. SHOPKEEPER QUERY & NOTIFICATION INDEXES
CREATE INDEX IF NOT EXISTS idx_seller_orders_seller_created_at
    ON public.seller_orders(seller_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_seller_orders_seller_status
    ON public.seller_orders(seller_id, status);

-- 4. UPDATE cancel_order_atomic TO ACCOUNT FOR EXPANDED PRE-SHIPMENT & REJECTED STATES
CREATE OR REPLACE FUNCTION public.cancel_order_atomic(
    p_order_id UUID,
    p_user_id UUID,
    p_user_role TEXT,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
    v_so RECORD;
    v_item RECORD;
    v_transitioned_so_ids UUID[] := ARRAY[]::UUID[];
    v_has_shipped_or_fulfilled BOOLEAN := FALSE;
    v_result JSONB;
    v_reason TEXT;
BEGIN
    -- 1. Fail-fast bounded lock timeout (5 seconds)
    SET LOCAL lock_timeout = '5s';

    v_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'Order cancelled');

    -- 2. Step 1 of Lock Hierarchy: Lock parent order row exclusively
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    -- 3. Validate customer ownership / admin privileges
    IF p_user_role <> 'admin' AND v_order.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to cancel this order.';
    END IF;

    -- 4. Check already cancelled
    IF v_order.status = 'cancelled' THEN
        RAISE EXCEPTION 'ORDER_ALREADY_CANCELLED: This order is already cancelled.';
    END IF;

    -- 5. Check terminal / fulfillment states on parent
    IF v_order.status IN ('delivered', 'partially_delivered', 'returned', 'partially_returned') THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_FULFILLED: Orders with delivered or returned items cannot be cancelled.';
    END IF;

    IF v_order.status IN ('shipped', 'partially_shipped') THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_SHIPPED: Shipped orders cannot be cancelled directly. Goods in transit must follow the return/RTO workflow.';
    END IF;

    -- 6. Inspect child seller orders for any in-transit or fulfilled sub-orders
    SELECT EXISTS (
        SELECT 1 FROM public.seller_orders
        WHERE order_id = p_order_id
          AND status IN ('shipped', 'delivered', 'returned')
    ) INTO v_has_shipped_or_fulfilled;

    IF v_has_shipped_or_fulfilled THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_IN_TRANSIT: One or more sub-orders are already shipped, delivered, or returned.';
    END IF;

    -- 7. Transition parent order to cancelled
    UPDATE public.orders
    SET status = 'cancelled',
        updated_at = NOW()
    WHERE id = p_order_id;

    INSERT INTO public.order_status_history (
        order_id,
        previous_status,
        new_status,
        changed_by,
        reason
    ) VALUES (
        p_order_id,
        v_order.status,
        'cancelled',
        p_user_id,
        v_reason
    );

    -- 8. Step 2 of Lock Hierarchy: Lock & Cancel active pre-shipment seller orders in DETERMINISTIC UUID order
    -- Already cancelled/rejected sub-orders are excluded so stock is never double-restored.
    FOR v_so IN
        SELECT id, status
        FROM public.seller_orders
        WHERE order_id = p_order_id
          AND status IN ('pending', 'confirmed', 'accepted', 'processing', 'packed', 'ready_for_pickup')
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        UPDATE public.seller_orders
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE id = v_so.id;

        v_transitioned_so_ids := array_append(v_transitioned_so_ids, v_so.id);

        INSERT INTO public.order_status_history (
            seller_order_id,
            previous_status,
            new_status,
            changed_by,
            reason
        ) VALUES (
            v_so.id,
            v_so.status,
            'cancelled',
            p_user_id,
            v_reason
        );
    END LOOP;

    -- 9. Step 3 of Lock Hierarchy: Restore stock ONLY for sub-orders transitioned by THIS transaction
    IF array_length(v_transitioned_so_ids, 1) > 0 THEN
        FOR v_item IN
            SELECT oi.product_id, SUM(oi.quantity) AS total_qty
            FROM public.order_items oi
            WHERE oi.seller_order_id = ANY(v_transitioned_so_ids)
              AND oi.product_id IS NOT NULL
            GROUP BY oi.product_id
            ORDER BY oi.product_id ASC
        LOOP
            UPDATE public.products p
            SET quantity = p.quantity + v_item.total_qty,
                availability = CASE
                    WHEN p.is_deleted = TRUE THEN 'Out of Stock'
                    WHEN EXISTS (SELECT 1 FROM public.shops s WHERE s.id = p.shop_id AND s.is_active = FALSE) THEN 'Out of Stock'
                    WHEN (p.quantity + v_item.total_qty) > 0 THEN 'In Stock'
                    ELSE 'Out of Stock'
                END,
                updated_at = NOW()
            WHERE p.id = v_item.product_id;
        END LOOP;
    END IF;

    -- 10. Construct full backward-compatible OrderDTO JSON
    SELECT jsonb_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'userId', o.user_id,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'currency', o.currency,
        'subtotal', o.subtotal,
        'discountTotal', o.discount_total,
        'shippingTotal', o.shipping_total,
        'taxTotal', o.tax_total,
        'grandTotal', o.grand_total,
        'customerName', o.customer_name,
        'customerPhone', o.customer_phone,
        'shippingAddressSnapshot', o.shipping_address_snapshot,
        'sellerOrders', (
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', so.id,
                    'sellerOrderNumber', so.seller_order_number,
                    'orderId', so.order_id,
                    'shopId', so.shop_id,
                    'sellerId', so.seller_id,
                    'shopNameSnapshot', so.shop_name_snapshot,
                    'status', so.status,
                    'rejectionReason', so.rejection_reason,
                    'currency', so.currency,
                    'subtotal', so.subtotal,
                    'discountTotal', so.discount_total,
                    'shippingTotal', so.shipping_total,
                    'taxTotal', so.tax_total,
                    'totalAmount', so.total_amount,
                    'parentOrderStatus', o.status,
                    'acceptedAt', so.accepted_at,
                    'packedAt', so.packed_at,
                    'readyForPickupAt', so.ready_for_pickup_at,
                    'rejectedAt', so.rejected_at,
                    'items', (
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'id', oi.id,
                                'productId', oi.product_id,
                                'productName', oi.product_name,
                                'productImageUrl', oi.product_image_url,
                                'selectedVariant', oi.selected_variant,
                                'unitPrice', oi.unit_price,
                                'quantity', oi.quantity,
                                'discountAmount', oi.discount_amount,
                                'lineTotal', oi.line_total,
                                'currency', oi.currency
                            )
                            ORDER BY oi.id ASC
                        )
                        FROM public.order_items oi
                        WHERE oi.seller_order_id = so.id
                    ),
                    'createdAt', so.created_at,
                    'updatedAt', so.updated_at
                )
                ORDER BY so.id ASC
            )
            FROM public.seller_orders so
            WHERE so.order_id = o.id
        ),
        'createdAt', o.created_at
    ) INTO v_result
    FROM public.orders o
    WHERE o.id = p_order_id;

    RETURN v_result;
END;
$$;


-- 5. REFACTORED ATOMIC SELLER ORDER STATUS UPDATE WITH SHOPKEEPER WORKFLOW
CREATE OR REPLACE FUNCTION public.update_seller_order_status_atomic(
    p_seller_order_id UUID,
    p_new_status TEXT,
    p_user_id UUID,
    p_user_role TEXT,
    p_reason TEXT DEFAULT NULL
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
    v_item RECORD;
    v_is_valid_transition BOOLEAN := FALSE;
    v_new_parent_status TEXT;
    v_trimmed_reason TEXT;

    v_total_so INTEGER;
    v_delivered_so INTEGER;
    v_shipped_so INTEGER;
    v_cancelled_or_rejected_so INTEGER;
    v_processing_so INTEGER;
    v_confirmed_or_accepted_so INTEGER;
    v_pending_so INTEGER;
    v_returned_so INTEGER;

    v_result JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_trimmed_reason := NULLIF(TRIM(p_reason), '');

    -- 1. Discover parent order ID via immutable foreign key (Snapshot Read)
    SELECT order_id INTO v_order_id
    FROM public.seller_orders
    WHERE id = p_seller_order_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller order % does not exist.', p_seller_order_id;
    END IF;

    -- 2. Step 1 of Lock Hierarchy: Lock parent order row FIRST
    SELECT * INTO v_parent
    FROM public.orders
    WHERE id = v_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Parent order % does not exist.', v_order_id;
    END IF;

    -- 3. Step 2 of Lock Hierarchy: Lock target seller order row
    SELECT * INTO v_so
    FROM public.seller_orders
    WHERE id = p_seller_order_id
    FOR UPDATE;

    -- 4. Authorization check: Seller ownership or Admin
    IF p_user_role <> 'admin' AND v_so.seller_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to update this seller order.';
    END IF;

    -- 5. Idempotent no-op check: Returns full identical schema matching normal response
    IF v_so.status = p_new_status THEN
        SELECT jsonb_build_object(
            'id', so.id,
            'sellerOrderNumber', so.seller_order_number,
            'orderId', so.order_id,
            'parentOrderNumber', v_parent.order_number,
            'shopId', so.shop_id,
            'sellerId', so.seller_id,
            'shopNameSnapshot', so.shop_name_snapshot,
            'status', so.status,
            'rejectionReason', so.rejection_reason,
            'currency', so.currency,
            'subtotal', so.subtotal,
            'discountTotal', so.discount_total,
            'shippingTotal', so.shipping_total,
            'taxTotal', so.tax_total,
            'totalAmount', so.total_amount,
            'parentOrderStatus', v_parent.status,
            'paymentStatus', v_parent.payment_status,
            'acceptedAt', so.accepted_at,
            'packedAt', so.packed_at,
            'readyForPickupAt', so.ready_for_pickup_at,
            'rejectedAt', so.rejected_at,
            'items', (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', oi.id,
                        'productId', oi.product_id,
                        'productName', oi.product_name,
                        'productImageUrl', oi.product_image_url,
                        'selectedVariant', oi.selected_variant,
                        'unitPrice', oi.unit_price,
                        'quantity', oi.quantity,
                        'discountAmount', oi.discount_amount,
                        'lineTotal', oi.line_total,
                        'currency', oi.currency
                    )
                    ORDER BY oi.id ASC
                )
                FROM public.order_items oi
                WHERE oi.seller_order_id = so.id
            ),
            'createdAt', so.created_at,
            'updatedAt', so.updated_at
        ) INTO v_result
        FROM public.seller_orders so
        WHERE so.id = p_seller_order_id;

        RETURN v_result;
    END IF;

    -- 6. Terminal State Immutability for ALL roles (Removes admin bypass)
    IF v_so.status IN ('cancelled', 'rejected', 'returned') THEN
        RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Seller order % is in terminal state % and cannot be transitioned to %.',
            p_seller_order_id, v_so.status, p_new_status;
    END IF;

    -- 7. Mandatory rejection reason check
    IF p_new_status = 'rejected' AND v_trimmed_reason IS NULL THEN
        RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: A rejection reason is required when rejecting an order.';
    END IF;

    -- 8. Universal Transition Matrix:
    -- PENDING -> ACCEPTED / CONFIRMED / REJECTED / CANCELLED
    -- CONFIRMED -> ACCEPTED / PROCESSING / REJECTED / CANCELLED
    -- ACCEPTED -> PROCESSING / REJECTED / CANCELLED
    -- PROCESSING -> PACKED / CANCELLED
    -- PACKED -> READY_FOR_PICKUP / CANCELLED
    -- READY_FOR_PICKUP -> SHIPPED / CANCELLED
    -- SHIPPED -> DELIVERED
    -- DELIVERED -> terminal in ordinary seller status updates (WP-06 formal return lifecycle)
    CASE v_so.status
        WHEN 'pending' THEN
            v_is_valid_transition := (p_new_status IN ('accepted', 'confirmed', 'rejected', 'cancelled'));
        WHEN 'confirmed' THEN
            v_is_valid_transition := (p_new_status IN ('accepted', 'processing', 'rejected', 'cancelled'));
        WHEN 'accepted' THEN
            v_is_valid_transition := (p_new_status IN ('processing', 'rejected', 'cancelled'));
        WHEN 'processing' THEN
            v_is_valid_transition := (p_new_status IN ('packed', 'cancelled'));
        WHEN 'packed' THEN
            v_is_valid_transition := (p_new_status IN ('ready_for_pickup', 'cancelled'));
        WHEN 'ready_for_pickup' THEN
            v_is_valid_transition := (p_new_status IN ('shipped', 'cancelled'));
        WHEN 'shipped' THEN
            v_is_valid_transition := (p_new_status = 'delivered');
        ELSE
            v_is_valid_transition := FALSE;
    END CASE;

    IF NOT v_is_valid_transition THEN
        RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition seller order from % to %.',
            v_so.status, p_new_status;
    END IF;

    -- 9. Update seller order status & milestone timestamps
    UPDATE public.seller_orders
    SET status = p_new_status,
        rejection_reason = CASE WHEN p_new_status = 'rejected' THEN v_trimmed_reason ELSE rejection_reason END,
        accepted_at = CASE WHEN p_new_status = 'accepted' THEN COALESCE(accepted_at, NOW()) ELSE accepted_at END,
        packed_at = CASE WHEN p_new_status = 'packed' THEN COALESCE(packed_at, NOW()) ELSE packed_at END,
        ready_for_pickup_at = CASE WHEN p_new_status = 'ready_for_pickup' THEN COALESCE(ready_for_pickup_at, NOW()) ELSE ready_for_pickup_at END,
        rejected_at = CASE WHEN p_new_status = 'rejected' THEN COALESCE(rejected_at, NOW()) ELSE rejected_at END,
        updated_at = NOW()
    WHERE id = p_seller_order_id;

    INSERT INTO public.order_status_history (
        seller_order_id,
        previous_status,
        new_status,
        changed_by,
        reason
    ) VALUES (
        p_seller_order_id,
        v_so.status,
        p_new_status,
        p_user_id,
        COALESCE(v_trimmed_reason, 'Status updated by seller to ' || p_new_status)
    );

    -- 10. If cancelled OR rejected, restore stock in deterministic product ID order
    IF p_new_status IN ('cancelled', 'rejected') THEN
        FOR v_item IN
            SELECT product_id, SUM(quantity) AS total_qty
            FROM public.order_items
            WHERE seller_order_id = p_seller_order_id
              AND product_id IS NOT NULL
            GROUP BY product_id
            ORDER BY product_id ASC
        LOOP
            UPDATE public.products p
            SET quantity = p.quantity + v_item.total_qty,
                availability = CASE
                    WHEN p.is_deleted = TRUE THEN 'Out of Stock'
                    WHEN EXISTS (SELECT 1 FROM public.shops s WHERE s.id = p.shop_id AND s.is_active = FALSE) THEN 'Out of Stock'
                    WHEN (p.quantity + v_item.total_qty) > 0 THEN 'In Stock'
                    ELSE 'Out of Stock'
                END,
                updated_at = NOW()
            WHERE p.id = v_item.product_id;
        END LOOP;
    END IF;

    -- 11. Parent Order Status Re-aggregation (Respecting independent seller order lifecycles)
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE status = 'delivered'),
        COUNT(*) FILTER (WHERE status = 'shipped'),
        COUNT(*) FILTER (WHERE status IN ('cancelled', 'rejected')),
        COUNT(*) FILTER (WHERE status IN ('processing', 'packed', 'ready_for_pickup')),
        COUNT(*) FILTER (WHERE status IN ('confirmed', 'accepted')),
        COUNT(*) FILTER (WHERE status = 'pending'),
        COUNT(*) FILTER (WHERE status = 'returned')
    INTO
        v_total_so,
        v_delivered_so,
        v_shipped_so,
        v_cancelled_or_rejected_so,
        v_processing_so,
        v_confirmed_or_accepted_so,
        v_pending_so,
        v_returned_so
    FROM public.seller_orders
    WHERE order_id = v_order_id;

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
        IF v_delivered_so > 0 THEN
            v_new_parent_status := 'partially_delivered';
        ELSE
            v_new_parent_status := 'shipped';
        END IF;
    ELSIF v_shipped_so > 0 OR v_delivered_so > 0 THEN
        v_new_parent_status := 'partially_shipped';
    ELSIF (v_processing_so + v_cancelled_or_rejected_so) = v_total_so AND v_processing_so > 0 THEN
        v_new_parent_status := 'processing';
    ELSIF (v_confirmed_or_accepted_so + v_cancelled_or_rejected_so) = v_total_so AND v_confirmed_or_accepted_so > 0 THEN
        v_new_parent_status := 'confirmed';
    ELSIF v_cancelled_or_rejected_so > 0 AND (v_processing_so > 0 OR v_confirmed_or_accepted_so > 0 OR v_pending_so > 0) THEN
        v_new_parent_status := 'partially_cancelled';
    ELSIF v_processing_so > 0 THEN
        v_new_parent_status := 'processing';
    ELSIF v_confirmed_or_accepted_so > 0 THEN
        v_new_parent_status := 'confirmed';
    ELSE
        v_new_parent_status := v_parent.status;
    END IF;

    IF v_new_parent_status IS DISTINCT FROM v_parent.status THEN
        UPDATE public.orders
        SET status = v_new_parent_status,
            updated_at = NOW()
        WHERE id = v_order_id;

        INSERT INTO public.order_status_history (
            order_id,
            previous_status,
            new_status,
            changed_by,
            reason
        ) VALUES (
            v_order_id,
            v_parent.status,
            v_new_parent_status,
            p_user_id,
            'Status automatically reconciled from seller sub-order update'
        );
    END IF;

    -- 12. Full Return Payload
    SELECT jsonb_build_object(
        'id', so.id,
        'sellerOrderNumber', so.seller_order_number,
        'orderId', so.order_id,
        'parentOrderNumber', v_parent.order_number,
        'shopId', so.shop_id,
        'sellerId', so.seller_id,
        'shopNameSnapshot', so.shop_name_snapshot,
        'status', so.status,
        'rejectionReason', so.rejection_reason,
        'currency', so.currency,
        'subtotal', so.subtotal,
        'discountTotal', so.discount_total,
        'shippingTotal', so.shipping_total,
        'taxTotal', so.tax_total,
        'totalAmount', so.total_amount,
        'parentOrderStatus', COALESCE(v_new_parent_status, v_parent.status),
        'paymentStatus', v_parent.payment_status,
        'acceptedAt', so.accepted_at,
        'packedAt', so.packed_at,
        'readyForPickupAt', so.ready_for_pickup_at,
        'rejectedAt', so.rejected_at,
        'items', (
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', oi.id,
                    'productId', oi.product_id,
                    'productName', oi.product_name,
                    'productImageUrl', oi.product_image_url,
                    'selectedVariant', oi.selected_variant,
                    'unitPrice', oi.unit_price,
                    'quantity', oi.quantity,
                    'discountAmount', oi.discount_amount,
                    'lineTotal', oi.line_total,
                    'currency', oi.currency
                )
                ORDER BY oi.id ASC
            )
            FROM public.order_items oi
            WHERE oi.seller_order_id = so.id
        ),
        'createdAt', so.created_at,
        'updatedAt', so.updated_at
    ) INTO v_result
    FROM public.seller_orders so
    WHERE so.id = p_seller_order_id;

    RETURN v_result;
END;
$$;

-- 6. GRANTS
REVOKE EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) TO service_role;

REVOKE EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) TO service_role;
