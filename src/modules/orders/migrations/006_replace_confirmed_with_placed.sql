-- ============================================================================
-- DEEDA-MART: REPLACE 'confirmed' STATUS WITH 'placed' ACROSS ORDERS & PAYMENTS
-- Migration: 006_replace_confirmed_with_placed.sql
--
-- Changes:
--   1. Backfills existing 'confirmed' rows in orders, seller_orders, and
--      order_status_history to 'placed'.
--   2. Replaces orders_status_check and seller_orders_status_check removing
--      'confirmed' and adding 'placed'.
--   3. Updates confirm_payment_atomic (WP-02) to transition paid orders &
--      sub-orders from pending_payment/pending to 'placed'.
--   4. Updates cancel_order_atomic and update_seller_order_status_atomic
--      to enforce the 'placed' status lifecycle and parent aggregation.
-- ============================================================================

-- 1. DROP EXISTING STATUS CONSTRAINTS FIRST SO BACKFILL CAN PROCEED CLEANLY
DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.orders'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%status%'
          AND pg_get_constraintdef(oid) NOT LIKE '%payment_status%'
    LOOP
        EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS %I', v_con.conname);
    END LOOP;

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

-- 2. BACKFILL EXISTING 'confirmed' DATA TO 'placed'
UPDATE public.orders
SET status = 'placed',
    updated_at = NOW()
WHERE status = 'confirmed';

UPDATE public.seller_orders
SET status = 'placed',
    updated_at = NOW()
WHERE status = 'confirmed';

UPDATE public.order_status_history
SET previous_status = 'placed'
WHERE previous_status = 'confirmed';

UPDATE public.order_status_history
SET new_status = 'placed'
WHERE new_status = 'confirmed';

-- 3. RECREATE CONSTRAINTS WITH 'placed' (AND WITHOUT 'confirmed')
ALTER TABLE public.orders ADD CONSTRAINT orders_status_check
    CHECK (status IN (
        'pending_payment',
        'placed',
        'processing',
        'partially_shipped',
        'shipped',
        'partially_delivered',
        'delivered',
        'cancelled',
        'partially_cancelled',
        'returned',
        'partially_returned'
    ));

ALTER TABLE public.seller_orders ADD CONSTRAINT seller_orders_status_check
    CHECK (status IN (
        'pending',
        'placed',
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

-- 4. UPDATE confirm_payment_atomic TO TRANSITION ORDERS & SELLER_ORDERS TO 'placed'
CREATE OR REPLACE FUNCTION public.confirm_payment_atomic(
    p_payment_attempt_id UUID,
    p_gateway_payment_id TEXT,
    p_gateway_order_id TEXT,
    p_amount NUMERIC,
    p_currency TEXT,
    p_payment_method TEXT DEFAULT NULL,
    p_gateway_response JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pa_payment_id UUID;
    v_order_id UUID;
    v_user_id UUID;

    v_order RECORD;
    v_payment RECORD;
    v_attempt RECORD;
    v_existing_tx RECORD;

    v_now TIMESTAMPTZ := NOW();
    v_should_advance_status BOOLEAN := FALSE;
    v_is_overpayment BOOLEAN := FALSE;
    v_tx_id UUID;
    v_detected_method TEXT;
    v_order_history_reason TEXT;
    v_tx_notes TEXT;
    v_result JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    -- 1. Resolve hierarchy via snapshot read on immutable foreign keys
    SELECT pa.payment_id, p.order_id, p.user_id
    INTO v_pa_payment_id, v_order_id, v_user_id
    FROM public.payment_attempts pa
    JOIN public.payments p ON p.id = pa.payment_id
    WHERE pa.id = p_payment_attempt_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ATTEMPT_NOT_FOUND: Payment attempt % does not exist.', p_payment_attempt_id;
    END IF;

    -- 2. Lock parent order FIRST
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Parent order % does not exist.', v_order_id;
    END IF;

    -- 3. Lock payments SECOND
    SELECT * INTO v_payment
    FROM public.payments
    WHERE id = v_pa_payment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND: Parent payment record % does not exist.', v_pa_payment_id;
    END IF;

    -- 4. Lock payment_attempts THIRD
    SELECT * INTO v_attempt
    FROM public.payment_attempts
    WHERE id = p_payment_attempt_id
    FOR UPDATE;

    -- 5. Gateway Contract Validation
    IF UPPER(TRIM(p_currency)) <> UPPER(TRIM(v_payment.currency)) THEN
        RAISE EXCEPTION 'CURRENCY_MISMATCH: Gateway currency % does not match payment currency %.', p_currency, v_payment.currency;
    END IF;

    IF ROUND(p_amount::NUMERIC) <> ROUND(v_payment.amount::NUMERIC) THEN
        RAISE EXCEPTION 'AMOUNT_MISMATCH: Gateway amount % does not match expected payment amount %.', p_amount, v_payment.amount;
    END IF;

    IF v_attempt.gateway_order_id IS NOT NULL AND p_gateway_order_id IS NOT NULL THEN
        IF TRIM(v_attempt.gateway_order_id) <> TRIM(p_gateway_order_id) THEN
            RAISE EXCEPTION 'GATEWAY_ORDER_MISMATCH: Gateway order ID % does not match attempt gateway order %.', p_gateway_order_id, v_attempt.gateway_order_id;
        END IF;
    END IF;

    -- 6. Idempotency Check: Existing Capture Transaction
    SELECT * INTO v_existing_tx
    FROM public.transactions
    WHERE gateway = 'razorpay'
      AND gateway_transaction_id = p_gateway_payment_id
      AND type = 'capture';

    IF FOUND AND v_existing_tx.status = 'succeeded' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'orderId', v_order.id,
            'paymentId', v_payment.id,
            'paymentAttemptId', v_attempt.id,
            'transactionId', v_existing_tx.id,
            'gatewayPaymentId', p_gateway_payment_id,
            'paymentStatus', v_payment.status,
            'orderStatus', v_order.status,
            'paymentMethod', COALESCE(p_payment_method, v_payment.payment_method),
            'amount', v_payment.amount,
            'currency', v_payment.currency,
            'isOverpayment', FALSE,
            'message', 'Payment already verified and captured'
        );
    END IF;

    v_detected_method := COALESCE(p_payment_method, v_payment.payment_method, v_attempt.payment_method);

    IF v_payment.status = 'paid' AND v_payment.gateway_payment_id IS NOT NULL AND v_payment.gateway_payment_id <> p_gateway_payment_id THEN
        v_is_overpayment := TRUE;
    END IF;

    -- 7. Determine Status Advancement and Cancellation Policy (DP-04)
    IF v_order.status IN ('cancelled', 'partially_cancelled') THEN
        v_should_advance_status := FALSE;
        v_order_history_reason := 'Payment captured for cancelled order (' || p_gateway_payment_id || ') - pending refund reconciliation';
        v_tx_notes := 'OVERPAYMENT_OR_CANCELLED: Payment captured for cancelled order (first gateway ref: ' || COALESCE(v_payment.gateway_payment_id, 'none') || ')';
    ELSIF v_order.status = 'pending_payment' THEN
        v_should_advance_status := TRUE;
        v_order_history_reason := 'Payment received; order placed (' || p_gateway_payment_id || ')';
        v_tx_notes := NULL;
    ELSE
        v_should_advance_status := FALSE;
        v_order_history_reason := 'Payment captured for order in status ' || v_order.status || ' (' || p_gateway_payment_id || ')';
        v_tx_notes := CASE WHEN v_is_overpayment THEN 'OVERPAYMENT_DETECTED: Multiple captured attempts' ELSE NULL END;
    END IF;

    -- 8. Update payment_attempts record
    UPDATE public.payment_attempts
    SET status = 'succeeded',
        gateway_payment_id = p_gateway_payment_id,
        payment_method = v_detected_method,
        gateway_response = COALESCE(p_gateway_response, gateway_response),
        completed_at = v_now,
        updated_at = v_now
    WHERE id = v_attempt.id;

    -- 9. Update payments record
    UPDATE public.payments
    SET status = 'paid',
        gateway_payment_id = COALESCE(gateway_payment_id, p_gateway_payment_id),
        payment_method = v_detected_method,
        paid_at = COALESCE(paid_at, v_now),
        metadata = CASE
            WHEN v_is_overpayment THEN
                jsonb_set(
                    COALESCE(metadata, '{}'::JSONB),
                    '{additional_captured_payments}',
                    COALESCE(metadata->'additional_captured_payments', '[]'::JSONB) || jsonb_build_array(
                        jsonb_build_object(
                            'gatewayPaymentId', p_gateway_payment_id,
                            'gatewayOrderId', p_gateway_order_id,
                            'amount', p_amount,
                            'capturedAt', v_now
                        )
                    )
                ) || '{"overpayment_detected": true}'::JSONB
            ELSE metadata
        END,
        updated_at = v_now
    WHERE id = v_payment.id;

    -- 10. Record in public.transactions (Immutable Financial Ledger)
    INSERT INTO public.transactions (
        payment_id,
        payment_attempt_id,
        currency,
        gateway,
        gateway_transaction_id,
        type,
        status,
        amount,
        idempotency_key,
        gateway_response,
        notes,
        processed_at,
        created_at,
        updated_at
    ) VALUES (
        v_payment.id,
        v_attempt.id,
        v_payment.currency,
        'razorpay',
        p_gateway_payment_id,
        'capture',
        'succeeded',
        v_payment.amount,
        v_attempt.idempotency_key,
        p_gateway_response,
        v_tx_notes,
        v_now,
        v_now,
        v_now
    )
    RETURNING id INTO v_tx_id;

    -- 11. Update orders, seller_orders, and order_status_history
    IF v_order.status IN ('cancelled', 'partially_cancelled') THEN
        UPDATE public.orders
        SET payment_status = 'paid',
            updated_at = v_now
        WHERE id = v_order.id;

        INSERT INTO public.order_status_history (
            order_id,
            previous_status,
            new_status,
            changed_by,
            reason,
            created_at
        ) VALUES (
            v_order.id,
            v_order.status,
            v_order.status,
            v_user_id,
            v_order_history_reason,
            v_now
        );
    ELSIF v_should_advance_status THEN
        -- Advance status from pending_payment to placed
        UPDATE public.orders
        SET status = 'placed',
            payment_status = 'paid',
            updated_at = v_now
        WHERE id = v_order.id;

        -- Advance child seller orders from pending to placed
        UPDATE public.seller_orders
        SET status = 'placed',
            updated_at = v_now
        WHERE order_id = v_order.id
          AND status = 'pending';

        INSERT INTO public.order_status_history (
            order_id,
            previous_status,
            new_status,
            changed_by,
            reason,
            created_at
        ) VALUES (
            v_order.id,
            'pending_payment',
            'placed',
            v_user_id,
            v_order_history_reason,
            v_now
        );
    ELSE
        IF v_order.payment_status <> 'paid' THEN
            UPDATE public.orders
            SET payment_status = 'paid',
                updated_at = v_now
            WHERE id = v_order.id;

            INSERT INTO public.order_status_history (
                order_id,
                previous_status,
                new_status,
                changed_by,
                reason,
                created_at
            ) VALUES (
                v_order.id,
                v_order.status,
                v_order.status,
                v_user_id,
                v_order_history_reason,
                v_now
            );
        END IF;
    END IF;

    v_result := jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'orderId', v_order.id,
        'paymentId', v_payment.id,
        'paymentAttemptId', v_attempt.id,
        'transactionId', v_tx_id,
        'gatewayPaymentId', p_gateway_payment_id,
        'paymentStatus', 'paid',
        'orderStatus', CASE WHEN v_should_advance_status THEN 'placed' ELSE v_order.status END,
        'paymentMethod', v_detected_method,
        'amount', v_payment.amount,
        'currency', v_payment.currency,
        'isOverpayment', v_is_overpayment,
        'paidAt', v_now,
        'message', 'Payment verified and order placed successfully'
    );

    RETURN v_result;
END;
$$;


-- 5. UPDATE cancel_order_atomic TO SUPPORT 'placed' INSTEAD OF 'confirmed'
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
    SET LOCAL lock_timeout = '5s';

    v_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'Order cancelled');

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    IF p_user_role <> 'admin' AND v_order.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to cancel this order.';
    END IF;

    IF v_order.status = 'cancelled' THEN
        RAISE EXCEPTION 'ORDER_ALREADY_CANCELLED: This order is already cancelled.';
    END IF;

    IF v_order.status IN ('delivered', 'partially_delivered', 'returned', 'partially_returned') THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_FULFILLED: Orders with delivered or returned items cannot be cancelled.';
    END IF;

    IF v_order.status IN ('shipped', 'partially_shipped') THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_SHIPPED: Shipped orders cannot be cancelled directly. Goods in transit must follow the return/RTO workflow.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.seller_orders
        WHERE order_id = p_order_id
          AND status IN ('shipped', 'delivered', 'returned')
    ) INTO v_has_shipped_or_fulfilled;

    IF v_has_shipped_or_fulfilled THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_IN_TRANSIT: One or more sub-orders are already shipped, delivered, or returned.';
    END IF;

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

    FOR v_so IN
        SELECT id, status
        FROM public.seller_orders
        WHERE order_id = p_order_id
          AND status IN ('pending', 'placed', 'accepted', 'processing', 'packed', 'ready_for_pickup')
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


-- 6. UPDATE update_seller_order_status_atomic TO REPLACE 'confirmed' WITH 'placed'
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
    v_placed_or_accepted_so INTEGER;
    v_pending_so INTEGER;
    v_returned_so INTEGER;

    v_result JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_trimmed_reason := NULLIF(TRIM(p_reason), '');

    SELECT order_id INTO v_order_id
    FROM public.seller_orders
    WHERE id = p_seller_order_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller order % does not exist.', p_seller_order_id;
    END IF;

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

    IF p_user_role <> 'admin' AND v_so.seller_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to update this seller order.';
    END IF;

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

    IF v_so.status IN ('cancelled', 'rejected', 'returned') THEN
        RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Seller order % is in terminal state % and cannot be transitioned to %.',
            p_seller_order_id, v_so.status, p_new_status;
    END IF;

    IF p_new_status = 'rejected' AND v_trimmed_reason IS NULL THEN
        RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: A rejection reason is required when rejecting an order.';
    END IF;

    -- Transition matrix (without 'confirmed'; 'pending'/'placed' -> 'accepted'/'rejected'/'cancelled'):
    CASE v_so.status
        WHEN 'pending' THEN
            v_is_valid_transition := (p_new_status IN ('placed', 'accepted', 'rejected', 'cancelled'));
        WHEN 'placed' THEN
            v_is_valid_transition := (p_new_status IN ('accepted', 'rejected', 'cancelled'));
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
        v_total_so,
        v_delivered_so,
        v_shipped_so,
        v_cancelled_or_rejected_so,
        v_processing_so,
        v_placed_or_accepted_so,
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

-- 7. GRANTS
REVOKE EXECUTE ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) TO service_role;

REVOKE EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) TO service_role;

REVOKE EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) TO service_role;
