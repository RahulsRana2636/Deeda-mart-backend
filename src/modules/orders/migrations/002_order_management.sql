-- ============================================================================
-- DEEDA-MART: ORDER MANAGEMENT RPCs (PHASE 3)
-- Atomic Order Cancellation, Sub-Order Status Transitions & Parent Re-aggregation
-- ============================================================================

-- 1. ATOMIC ORDER CANCELLATION RPC FUNCTION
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
    v_result JSONB;
    v_reason TEXT;
BEGIN
    v_reason := COALESCE(TRIM(p_reason), 'Order cancelled by customer');

    -- 1. Lock parent order row for update
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    -- 2. Validate customer ownership / admin privileges
    IF p_user_role <> 'admin' AND v_order.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to cancel this order.';
    END IF;

    -- 3. Check already cancelled
    IF v_order.status = 'cancelled' THEN
        RAISE EXCEPTION 'ORDER_ALREADY_CANCELLED: This order is already cancelled.';
    END IF;

    -- 4. Check terminal / ineligible states
    IF v_order.status IN ('delivered', 'partially_delivered') THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_DELIVERED: Delivered or partially delivered orders cannot be cancelled.';
    END IF;

    IF v_order.status IN ('shipped', 'partially_shipped') AND p_user_role <> 'admin' THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_SHIPPED: Shipped orders cannot be cancelled directly. Please initiate a return upon delivery.';
    END IF;

    -- 5. Transition parent order to cancelled
    UPDATE public.orders
    SET status = 'cancelled',
        updated_at = NOW()
    WHERE id = p_order_id;

    -- Record status history for parent order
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

    -- 6. Cancel each active seller order & restore stock
    FOR v_so IN
        SELECT id, status
        FROM public.seller_orders
        WHERE order_id = p_order_id
          AND status NOT IN ('cancelled', 'delivered')
        FOR UPDATE
    LOOP
        -- Update seller order status
        UPDATE public.seller_orders
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE id = v_so.id;

        -- Record status history for seller order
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

        -- Restore product quantities for items in this seller order
        FOR v_item IN
            SELECT product_id, quantity
            FROM public.order_items
            WHERE seller_order_id = v_so.id
              AND product_id IS NOT NULL
        LOOP
            UPDATE public.products
            SET quantity = quantity + v_item.quantity,
                availability = 'In Stock',
                updated_at = NOW()
            WHERE id = v_item.product_id;
        END LOOP;
    END LOOP;

    -- 7. Build normalized return payload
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
                    'shopId', so.shop_id,
                    'sellerId', so.seller_id,
                    'shopNameSnapshot', so.shop_name_snapshot,
                    'status', so.status,
                    'currency', so.currency,
                    'subtotal', so.subtotal,
                    'discountTotal', so.discount_total,
                    'shippingTotal', so.shipping_total,
                    'taxTotal', so.tax_total,
                    'totalAmount', so.total_amount,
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
                        )
                        FROM public.order_items oi
                        WHERE oi.seller_order_id = so.id
                    ),
                    'createdAt', so.created_at
                )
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

-- Grant execution to service_role exclusively
REVOKE EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) TO service_role;


-- ============================================================================
-- 2. ATOMIC SELLER ORDER STATUS TRANSITION & PARENT AGGREGATION RPC FUNCTION
-- ============================================================================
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
    v_so RECORD;
    v_parent RECORD;
    v_item RECORD;
    v_is_valid_transition BOOLEAN := FALSE;
    v_new_parent_status TEXT;
    v_total_so INTEGER;
    v_delivered_so INTEGER;
    v_shipped_so INTEGER;
    v_cancelled_so INTEGER;
    v_processing_so INTEGER;
    v_confirmed_so INTEGER;
    v_result JSONB;
BEGIN
    -- 1. Lock seller order row for update
    SELECT * INTO v_so
    FROM public.seller_orders
    WHERE id = p_seller_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller order % does not exist.', p_seller_order_id;
    END IF;

    -- 2. Validate seller ownership / admin privileges
    IF p_user_role <> 'admin' AND v_so.seller_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to update this seller order.';
    END IF;

    -- 3. Lock parent order row for update
    SELECT * INTO v_parent
    FROM public.orders
    WHERE id = v_so.order_id
    FOR UPDATE;

    -- 4. Validate allowed state transitions
    IF v_so.status = p_new_status THEN
        -- No-op idempotent return
        SELECT jsonb_build_object(
            'id', so.id,
            'sellerOrderNumber', so.seller_order_number,
            'orderId', so.order_id,
            'shopId', so.shop_id,
            'sellerId', so.seller_id,
            'status', so.status,
            'parentOrderStatus', v_parent.status
        ) INTO v_result
        FROM public.seller_orders so
        WHERE so.id = p_seller_order_id;

        RETURN v_result;
    END IF;

    -- Transition rules:
    -- pending    -> confirmed, cancelled
    -- confirmed  -> processing, cancelled
    -- processing -> shipped, cancelled
    -- shipped    -> delivered
    -- delivered  -> returned
    -- cancelled  -> TERMINAL
    -- returned   -> TERMINAL
    CASE v_so.status
        WHEN 'pending' THEN
            v_is_valid_transition := (p_new_status IN ('confirmed', 'cancelled'));
        WHEN 'confirmed' THEN
            v_is_valid_transition := (p_new_status IN ('processing', 'cancelled'));
        WHEN 'processing' THEN
            v_is_valid_transition := (p_new_status IN ('shipped', 'cancelled'));
        WHEN 'shipped' THEN
            v_is_valid_transition := (p_new_status = 'delivered');
        WHEN 'delivered' THEN
            v_is_valid_transition := (p_new_status = 'returned');
        ELSE
            v_is_valid_transition := FALSE;
    END CASE;

    IF NOT v_is_valid_transition AND p_user_role <> 'admin' THEN
        RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition seller order from % to %.', v_so.status, p_new_status;
    END IF;

    -- 5. Update seller order status
    UPDATE public.seller_orders
    SET status = p_new_status,
        updated_at = NOW()
    WHERE id = p_seller_order_id;

    -- Record status history for seller order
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
        COALESCE(p_reason, 'Status updated by seller')
    );

    -- 6. If sub-order is cancelled, restore inventory for its items
    IF p_new_status = 'cancelled' THEN
        FOR v_item IN
            SELECT product_id, quantity
            FROM public.order_items
            WHERE seller_order_id = p_seller_order_id
              AND product_id IS NOT NULL
        LOOP
            UPDATE public.products
            SET quantity = quantity + v_item.quantity,
                availability = 'In Stock',
                updated_at = NOW()
            WHERE id = v_item.product_id;
        END LOOP;
    END IF;

    -- 7. Parent Order Status Re-aggregation
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE status = 'delivered'),
        COUNT(*) FILTER (WHERE status = 'shipped'),
        COUNT(*) FILTER (WHERE status = 'cancelled'),
        COUNT(*) FILTER (WHERE status = 'processing'),
        COUNT(*) FILTER (WHERE status = 'confirmed')
    INTO
        v_total_so,
        v_delivered_so,
        v_shipped_so,
        v_cancelled_so,
        v_processing_so,
        v_confirmed_so
    FROM public.seller_orders
    WHERE order_id = v_so.order_id;

    IF v_cancelled_so = v_total_so THEN
        v_new_parent_status := 'cancelled';
    ELSIF v_delivered_so = v_total_so THEN
        v_new_parent_status := 'delivered';
    ELSIF v_delivered_so > 0 THEN
        v_new_parent_status := 'partially_delivered';
    ELSIF (v_shipped_so + v_delivered_so) = (v_total_so - v_cancelled_so) AND (v_shipped_so + v_delivered_so) > 0 THEN
        v_new_parent_status := 'shipped';
    ELSIF v_shipped_so > 0 THEN
        v_new_parent_status := 'partially_shipped';
    ELSIF v_cancelled_so > 0 THEN
        v_new_parent_status := 'partially_cancelled';
    ELSIF v_processing_so > 0 THEN
        v_new_parent_status := 'processing';
    ELSIF v_confirmed_so > 0 THEN
        v_new_parent_status := 'confirmed';
    ELSE
        v_new_parent_status := v_parent.status;
    END IF;

    IF v_new_parent_status IS DISTINCT FROM v_parent.status THEN
        UPDATE public.orders
        SET status = v_new_parent_status,
            updated_at = NOW()
        WHERE id = v_so.order_id;

        INSERT INTO public.order_status_history (
            order_id,
            previous_status,
            new_status,
            changed_by,
            reason
        ) VALUES (
            v_so.order_id,
            v_parent.status,
            v_new_parent_status,
            p_user_id,
            'Status automatically reconciled from seller sub-order update'
        );
    END IF;

    -- 8. Return updated seller order representation
    SELECT jsonb_build_object(
        'id', so.id,
        'sellerOrderNumber', so.seller_order_number,
        'orderId', so.order_id,
        'shopId', so.shop_id,
        'sellerId', so.seller_id,
        'shopNameSnapshot', so.shop_name_snapshot,
        'status', so.status,
        'currency', so.currency,
        'subtotal', so.subtotal,
        'discountTotal', so.discount_total,
        'shippingTotal', so.shipping_total,
        'taxTotal', so.tax_total,
        'totalAmount', so.total_amount,
        'parentOrderStatus', COALESCE(v_new_parent_status, v_parent.status),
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
            )
            FROM public.order_items oi
            WHERE oi.seller_order_id = so.id
        ),
        'createdAt', so.created_at
    ) INTO v_result
    FROM public.seller_orders so
    WHERE so.id = p_seller_order_id;

    RETURN v_result;
END;
$$;

-- Grant execution to service_role exclusively
REVOKE EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) TO service_role;
