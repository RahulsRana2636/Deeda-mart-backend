-- ============================================================================
-- DEEDA-MART: PHASE 6 - ATOMIC INVENTORY OPERATIONS & LIFECYCLE RPCS
-- Migration: 002_inventory_atomic_rpcs.sql
--
-- Features:
--   1. Internal helper public._append_inventory_movement(...)
--   2. Reservation-aware create_order_atomic (online = reserve + TTL, COD = deduct)
--   3. Reservation-aware confirm_payment_atomic (commit hold -> deduct on-hand)
--   4. Reservation-aware fail_payment_attempt_atomic & record_timeout_refund_atomic
--   5. Reservation-aware cancel_order_atomic & update_seller_order_status_atomic
--   6. New Inventory RPCs:
--      - adjust_inventory_atomic
--      - bulk_adjust_inventory_atomic
--      - expire_inventory_reservations_atomic
--      - restock_order_refund_atomic
--      - reconcile_inventory_atomic
--   7. Strict service_role-only EXECUTE permissions.
-- ============================================================================


-- ============================================================================
-- 1. INTERNAL LEDGER HELPER
-- ============================================================================
CREATE OR REPLACE FUNCTION public._append_inventory_movement(
    p_product_id UUID,
    p_shop_id UUID,
    p_movement_type TEXT,
    p_reason TEXT,
    p_quantity_delta INTEGER,
    p_reserved_delta INTEGER,
    p_quantity_before INTEGER,
    p_quantity_after INTEGER,
    p_reserved_before INTEGER,
    p_reserved_after INTEGER,
    p_reference_type TEXT DEFAULT NULL,
    p_reference_id TEXT DEFAULT NULL,
    p_actor_id UUID DEFAULT NULL,
    p_actor_role TEXT DEFAULT NULL,
    p_idempotency_key TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_movement_id UUID;
BEGIN
    INSERT INTO public.inventory_movements (
        product_id,
        shop_id,
        movement_type,
        reason,
        quantity_delta,
        reserved_delta,
        quantity_before,
        quantity_after,
        reserved_before,
        reserved_after,
        available_before,
        available_after,
        reference_type,
        reference_id,
        actor_id,
        actor_role,
        idempotency_key,
        notes,
        metadata
    ) VALUES (
        p_product_id,
        p_shop_id,
        p_movement_type,
        p_reason,
        p_quantity_delta,
        p_reserved_delta,
        GREATEST(0, p_quantity_before),
        GREATEST(0, p_quantity_after),
        GREATEST(0, p_reserved_before),
        GREATEST(0, p_reserved_after),
        GREATEST(0, p_quantity_before - p_reserved_before),
        GREATEST(0, p_quantity_after - p_reserved_after),
        p_reference_type,
        p_reference_id,
        p_actor_id,
        p_actor_role,
        p_idempotency_key,
        p_notes,
        COALESCE(p_metadata, '{}'::JSONB)
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_movement_id;

    IF v_movement_id IS NULL AND p_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_movement_id
        FROM public.inventory_movements
        WHERE idempotency_key = p_idempotency_key
        LIMIT 1;
    END IF;

    RETURN v_movement_id;
END;
$$;


-- ============================================================================
-- 2. UPGRADE create_order_atomic (RESERVE FOR ONLINE, DEDUCT FOR COD)
-- ============================================================================
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER);

CREATE OR REPLACE FUNCTION public.create_order_atomic(
    p_user_id UUID,
    p_shipping_address_id UUID,
    p_idempotency_key TEXT,
    p_idempotency_hash TEXT,
    p_notes TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT 'cod',
    p_reservation_ttl_seconds INTEGER DEFAULT 900
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_existing_order JSONB;
    v_existing_hash TEXT;
    v_order_id UUID;
    v_order_number TEXT;
    v_cart_id UUID;
    v_cart_item RECORD;
    v_product RECORD;
    v_shop_active BOOLEAN;
    v_address RECORD;
    v_address_snapshot JSONB;
    v_customer_name TEXT;
    v_customer_phone TEXT;

    v_payment_method TEXT;
    v_initial_order_status TEXT;
    v_initial_seller_status TEXT;
    v_order_history_reason TEXT;
    v_seller_history_reason TEXT;
    v_reservation_ttl INTEGER;
    v_expires_at TIMESTAMPTZ;

    v_subtotal BIGINT := 0;
    v_discount_total BIGINT := 0;
    v_shipping_total BIGINT := 50;
    v_tax_total BIGINT := 0;
    v_grand_total BIGINT := 0;

    v_seller_shop RECORD;
    v_seller_order_id UUID;
    v_seller_order_number TEXT;
    v_seller_counter INTEGER := 0;
    v_seller_subtotal BIGINT;
    v_seller_discount BIGINT;
    v_seller_shipping BIGINT;
    v_seller_total BIGINT;
    v_is_first_seller BOOLEAN := TRUE;

    v_item_line_total BIGINT;
    v_item_discount BIGINT;
    v_item_unit_price BIGINT;

    v_qty_before INTEGER;
    v_res_before INTEGER;
    v_qty_after INTEGER;
    v_res_after INTEGER;
    v_final_order JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_payment_method := LOWER(TRIM(COALESCE(NULLIF(p_payment_method, ''), 'cod')));
    IF v_payment_method NOT IN ('cod', 'upi', 'card', 'netbanking', 'wallet', 'emi') THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Unsupported payment method %.', v_payment_method;
    END IF;

    v_reservation_ttl := GREATEST(60, COALESCE(p_reservation_ttl_seconds, 900));
    v_expires_at := NOW() + make_interval(secs => v_reservation_ttl);

    IF v_payment_method = 'cod' THEN
        v_initial_order_status := 'placed';
        v_initial_seller_status := 'placed';
        v_order_history_reason := 'Cash on Delivery order placed by customer';
        v_seller_history_reason := 'Cash on Delivery seller order placed upon checkout';
    ELSE
        v_initial_order_status := 'pending_payment';
        v_initial_seller_status := 'pending';
        v_order_history_reason := 'Checkout initiated; stock reserved awaiting online payment confirmation';
        v_seller_history_reason := 'Seller order initialized; stock reserved awaiting online payment';
    END IF;

    -- 1. Idempotency Check
    SELECT json_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'paymentMethod', o.payment_method,
        'grandTotal', o.grand_total,
        'isIdempotentReplay', true
    ), o.idempotency_hash
    INTO v_existing_order, v_existing_hash
    FROM public.orders o
    WHERE o.user_id = p_user_id AND o.idempotency_key = p_idempotency_key;

    IF v_existing_order IS NOT NULL THEN
        IF v_existing_hash <> p_idempotency_hash THEN
            RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Idempotency key reuse with different parameters.';
        END IF;
        RETURN v_existing_order;
    END IF;

    -- 2. Validate Shipping Address
    SELECT a.* INTO v_address
    FROM public.addresses a
    WHERE a.id = p_shipping_address_id;

    IF v_address.id IS NULL THEN
        RAISE EXCEPTION 'INVALID_ADDRESS: Shipping address does not exist.';
    END IF;

    IF v_address.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Shipping address does not belong to this user.';
    END IF;

    v_address_snapshot := jsonb_build_object(
        'id', v_address.id,
        'recipientName', v_address.recipient_name,
        'phone', v_address.phone,
        'houseBuilding', v_address.house_building,
        'street', v_address.street,
        'landmark', v_address.landmark,
        'locality', v_address.locality,
        'village', v_address.village,
        'city', v_address.city,
        'district', v_address.district,
        'state', v_address.state,
        'postalCode', v_address.postal_code,
        'country', v_address.country
    );
    v_customer_name := v_address.recipient_name;
    v_customer_phone := v_address.phone;

    -- 3. Validate Cart
    SELECT c.id INTO v_cart_id
    FROM public.carts c
    WHERE c.user_id = p_user_id;

    IF v_cart_id IS NULL THEN
        RAISE EXCEPTION 'CART_NOT_FOUND: Active cart not found.';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.cart_items WHERE cart_id = v_cart_id) THEN
        RAISE EXCEPTION 'CART_EMPTY: Cannot checkout with an empty cart.';
    END IF;

    -- 4. Lock and Validate Products in deterministic product_id order
    FOR v_cart_item IN
        SELECT ci.product_id, ci.quantity
        FROM public.cart_items ci
        WHERE ci.cart_id = v_cart_id
        ORDER BY ci.product_id ASC
    LOOP
        SELECT p.* INTO v_product
        FROM public.products p
        WHERE p.id = v_cart_item.product_id
        FOR UPDATE;

        IF v_product.id IS NULL OR v_product.is_deleted = TRUE THEN
            RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % does not exist or has been removed.', v_cart_item.product_id;
        END IF;

        IF v_product.shop_id IS NULL THEN
            RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: Product % is not assigned to any shop.', v_product.name;
        END IF;

        SELECT COALESCE(s.is_active, TRUE) INTO v_shop_active
        FROM public.shops s
        WHERE s.id = v_product.shop_id;

        IF v_shop_active = FALSE THEN
            RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: Shop for product % is currently inactive.', v_product.name;
        END IF;

        IF COALESCE(v_product.track_inventory, TRUE) = TRUE THEN
            IF v_product.availability <> 'In Stock' OR v_product.available_quantity < v_cart_item.quantity THEN
                RAISE EXCEPTION 'INSUFFICIENT_STOCK: Product % has insufficient available stock. Available: %, Requested: %',
                    v_product.name, COALESCE(v_product.available_quantity, 0), v_cart_item.quantity;
            END IF;
        END IF;

        v_item_unit_price := ROUND(v_product.price)::BIGINT;
        IF v_product.discount_price IS NOT NULL AND v_product.discount_price > 0 AND v_product.discount_price < v_product.price THEN
            v_item_discount := (ROUND(v_product.price - v_product.discount_price)::BIGINT) * v_cart_item.quantity;
        ELSE
            v_item_discount := 0;
        END IF;

        v_subtotal := v_subtotal + (v_item_unit_price * v_cart_item.quantity);
        v_discount_total := v_discount_total + v_item_discount;
    END LOOP;

    v_grand_total := v_subtotal - v_discount_total + v_shipping_total + v_tax_total;
    v_order_number := 'ORD-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    -- 5. Insert Parent Order
    INSERT INTO public.orders (
        order_number, user_id, status, payment_status, payment_method, currency,
        subtotal, discount_total, shipping_total, tax_total, grand_total,
        shipping_address_id, shipping_address_snapshot, customer_name, customer_phone,
        notes, idempotency_key, idempotency_hash
    ) VALUES (
        v_order_number, p_user_id, v_initial_order_status, 'unpaid', v_payment_method, 'INR',
        v_subtotal, v_discount_total, v_shipping_total, v_tax_total, v_grand_total,
        v_address.id, v_address_snapshot, v_customer_name, v_customer_phone,
        p_notes, p_idempotency_key, p_idempotency_hash
    ) RETURNING id INTO v_order_id;

    -- 6. Insert Parent Order Status History
    INSERT INTO public.order_status_history (
        order_id, previous_status, new_status, changed_by, reason
    ) VALUES (
        v_order_id, NULL, v_initial_order_status, p_user_id, v_order_history_reason
    );

    -- 7. Create Seller Sub-Orders, Order Items & Apply Inventory Reserve/Deduct
    FOR v_seller_shop IN
        SELECT DISTINCT p.shop_id, s.name AS shop_name, s.owner_id AS seller_id
        FROM public.cart_items ci
        JOIN public.products p ON p.id = ci.product_id
        JOIN public.shops s ON s.id = p.shop_id
        WHERE ci.cart_id = v_cart_id
        ORDER BY p.shop_id ASC
    LOOP
        v_seller_subtotal := 0;
        v_seller_discount := 0;

        FOR v_cart_item IN
            SELECT ci.quantity, p.price, p.discount_price
            FROM public.cart_items ci
            JOIN public.products p ON p.id = ci.product_id
            WHERE ci.cart_id = v_cart_id AND p.shop_id = v_seller_shop.shop_id
        LOOP
            v_item_unit_price := ROUND(v_cart_item.price)::BIGINT;
            IF v_cart_item.discount_price IS NOT NULL AND v_cart_item.discount_price > 0 AND v_cart_item.discount_price < v_cart_item.price THEN
                v_item_discount := (ROUND(v_cart_item.price - v_cart_item.discount_price)::BIGINT) * v_cart_item.quantity;
            ELSE
                v_item_discount := 0;
            END IF;

            v_seller_subtotal := v_seller_subtotal + (v_item_unit_price * v_cart_item.quantity);
            v_seller_discount := v_seller_discount + v_item_discount;
        END LOOP;

        IF v_is_first_seller THEN
            v_seller_shipping := v_shipping_total;
            v_is_first_seller := FALSE;
        ELSE
            v_seller_shipping := 0;
        END IF;

        v_seller_total := v_seller_subtotal - v_seller_discount + v_seller_shipping;

        v_seller_counter := v_seller_counter + 1;
        v_seller_order_number := v_order_number || '-S' || CASE
            WHEN v_seller_counter < 10 THEN '0' || v_seller_counter::TEXT
            ELSE v_seller_counter::TEXT
        END;

        INSERT INTO public.seller_orders (
            seller_order_number, order_id, shop_id, seller_id, shop_name_snapshot,
            status, currency, subtotal, discount_total, shipping_total, tax_total, total_amount
        ) VALUES (
            v_seller_order_number, v_order_id, v_seller_shop.shop_id, v_seller_shop.seller_id,
            v_seller_shop.shop_name, v_initial_seller_status, 'INR',
            v_seller_subtotal, v_seller_discount, v_seller_shipping, 0, v_seller_total
        ) RETURNING id INTO v_seller_order_id;

        INSERT INTO public.order_status_history (
            seller_order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            v_seller_order_id, NULL, v_initial_seller_status, p_user_id, v_seller_history_reason
        );

        FOR v_cart_item IN
            SELECT
                ci.product_id, ci.quantity, p.name, p.sku, p.image_url, p.price, p.discount_price,
                p.color, p.size, p.quantity AS current_qty, p.reserved_quantity AS current_res,
                p.track_inventory
            FROM public.cart_items ci
            JOIN public.products p ON p.id = ci.product_id
            WHERE ci.cart_id = v_cart_id AND p.shop_id = v_seller_shop.shop_id
            ORDER BY ci.product_id ASC
        LOOP
            v_item_unit_price := ROUND(v_cart_item.price)::BIGINT;
            IF v_cart_item.discount_price IS NOT NULL AND v_cart_item.discount_price > 0 AND v_cart_item.discount_price < v_cart_item.price THEN
                v_item_discount := (ROUND(v_cart_item.price - v_cart_item.discount_price)::BIGINT) * v_cart_item.quantity;
            ELSE
                v_item_discount := 0;
            END IF;

            v_item_line_total := (v_item_unit_price * v_cart_item.quantity) - v_item_discount;

            INSERT INTO public.order_items (
                seller_order_id, product_id, product_name, product_sku, product_image_url,
                selected_variant, unit_price, quantity, discount_amount, tax_amount, line_total, currency
            ) VALUES (
                v_seller_order_id, v_cart_item.product_id, v_cart_item.name, v_cart_item.sku, v_cart_item.image_url,
                jsonb_build_object('color', v_cart_item.color, 'size', v_cart_item.size),
                v_item_unit_price, v_cart_item.quantity, v_item_discount, 0, v_item_line_total, 'INR'
            );

            IF COALESCE(v_cart_item.track_inventory, TRUE) = TRUE THEN
                v_qty_before := v_cart_item.current_qty;
                v_res_before := v_cart_item.current_res;

                IF v_payment_method = 'cod' THEN
                    v_qty_after := v_qty_before - v_cart_item.quantity;
                    v_res_after := v_res_before;

                    UPDATE public.products
                    SET quantity = v_qty_after,
                        updated_at = NOW()
                    WHERE id = v_cart_item.product_id;

                    PERFORM public._append_inventory_movement(
                        v_cart_item.product_id,
                        v_seller_shop.shop_id,
                        'deduct',
                        'cod_order_placed',
                        -v_cart_item.quantity,
                        0,
                        v_qty_before,
                        v_qty_after,
                        v_res_before,
                        v_res_after,
                        'order',
                        v_order_id::TEXT,
                        p_user_id,
                        'user',
                        'order:' || v_order_id::TEXT || ':deduct:' || v_cart_item.product_id::TEXT,
                        'COD order placed: immediate stock deduction',
                        jsonb_build_object('orderNumber', v_order_number, 'sellerOrderId', v_seller_order_id)
                    );
                ELSE
                    v_qty_after := v_qty_before;
                    v_res_after := v_res_before + v_cart_item.quantity;

                    UPDATE public.products
                    SET reserved_quantity = v_res_after,
                        updated_at = NOW()
                    WHERE id = v_cart_item.product_id;

                    INSERT INTO public.inventory_reservations (
                        order_id, seller_order_id, product_id, shop_id, quantity, status, expires_at
                    ) VALUES (
                        v_order_id, v_seller_order_id, v_cart_item.product_id, v_seller_shop.shop_id,
                        v_cart_item.quantity, 'active', v_expires_at
                    )
                    ON CONFLICT (order_id, product_id) DO NOTHING;

                    PERFORM public._append_inventory_movement(
                        v_cart_item.product_id,
                        v_seller_shop.shop_id,
                        'reserve',
                        'online_checkout_initiated',
                        0,
                        v_cart_item.quantity,
                        v_qty_before,
                        v_qty_after,
                        v_res_before,
                        v_res_after,
                        'order',
                        v_order_id::TEXT,
                        p_user_id,
                        'user',
                        'order:' || v_order_id::TEXT || ':reserve:' || v_cart_item.product_id::TEXT,
                        'Online order initiated: stock reserved until ' || v_expires_at::TEXT,
                        jsonb_build_object('orderNumber', v_order_number, 'sellerOrderId', v_seller_order_id, 'expiresAt', v_expires_at)
                    );
                END IF;
            END IF;
        END LOOP;
    END LOOP;

    -- 8. Clear Cart Items atomically
    DELETE FROM public.cart_items WHERE cart_id = v_cart_id;

    -- 9. Return structured order response
    SELECT json_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'paymentMethod', o.payment_method,
        'currency', o.currency,
        'subtotal', o.subtotal,
        'discountTotal', o.discount_total,
        'shippingTotal', o.shipping_total,
        'taxTotal', o.tax_total,
        'grandTotal', o.grand_total,
        'createdAt', o.created_at,
        'isIdempotentReplay', false
    ) INTO v_final_order
    FROM public.orders o
    WHERE o.id = v_order_id;

    RETURN v_final_order;
END;
$$;


-- ============================================================================
-- 3. UPGRADE confirm_payment_atomic (COMMIT RESERVATION -> PHYSICAL DEDUCTION)
-- ============================================================================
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
    v_res RECORD;
    v_item RECORD;
    v_product RECORD;
    v_failed_so_ids UUID[] := ARRAY[]::UUID[];
    v_has_reservations BOOLEAN := FALSE;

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

    SELECT pa.payment_id, p.order_id, p.user_id
    INTO v_pa_payment_id, v_order_id, v_user_id
    FROM public.payment_attempts pa
    JOIN public.payments p ON p.id = pa.payment_id
    WHERE pa.id = p_payment_attempt_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ATTEMPT_NOT_FOUND: Payment attempt % does not exist.', p_payment_attempt_id;
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Parent order % does not exist.', v_order_id;
    END IF;

    SELECT * INTO v_payment FROM public.payments WHERE id = v_pa_payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND: Parent payment record % does not exist.', v_pa_payment_id;
    END IF;

    SELECT * INTO v_attempt FROM public.payment_attempts WHERE id = p_payment_attempt_id FOR UPDATE;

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
            'paymentMethod', COALESCE(p_payment_method, v_payment.payment_method, v_order.payment_method),
            'amount', v_payment.amount,
            'currency', v_payment.currency,
            'isOverpayment', FALSE,
            'message', 'Payment already verified and captured'
        );
    END IF;

    v_detected_method := COALESCE(p_payment_method, v_payment.payment_method, v_attempt.payment_method, v_order.payment_method);

    IF v_payment.status = 'paid' AND v_payment.gateway_payment_id IS NOT NULL AND v_payment.gateway_payment_id <> p_gateway_payment_id THEN
        v_is_overpayment := TRUE;
    END IF;

    IF v_order.status IN ('cancelled', 'partially_cancelled') THEN
        v_should_advance_status := FALSE;
        v_order_history_reason := 'Payment captured for cancelled order (' || p_gateway_payment_id || ') - pending refund reconciliation';
        v_tx_notes := 'OVERPAYMENT_OR_CANCELLED: Payment captured for cancelled order (first gateway ref: ' || COALESCE(v_payment.gateway_payment_id, 'none') || ')';
    ELSIF v_order.status IN ('pending_payment', 'payment_failed') THEN
        v_should_advance_status := TRUE;
        v_order_history_reason := 'Payment confirmed; order placed (' || p_gateway_payment_id || ')';
        v_tx_notes := NULL;
    ELSE
        v_should_advance_status := FALSE;
        v_order_history_reason := 'Payment captured for order in status ' || v_order.status || ' (' || p_gateway_payment_id || ')';
        v_tx_notes := CASE WHEN v_is_overpayment THEN 'OVERPAYMENT_DETECTED: Multiple captured attempts' ELSE NULL END;
    END IF;

    -- Commit active reservations OR recover from released/expired holds deterministically
    IF v_should_advance_status THEN
        SELECT EXISTS (
            SELECT 1 FROM public.inventory_reservations WHERE order_id = v_order.id
        ) INTO v_has_reservations;

        IF v_has_reservations THEN
            FOR v_res IN
                SELECT ir.*
                FROM public.inventory_reservations ir
                WHERE ir.order_id = v_order.id
                ORDER BY ir.product_id ASC
                FOR UPDATE
            LOOP
                SELECT p.* INTO v_product
                FROM public.products p
                WHERE p.id = v_res.product_id
                FOR UPDATE;

                IF v_product.id IS NULL OR v_product.is_deleted = TRUE THEN
                    RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % is no longer available for capture.', v_res.product_id;
                END IF;

                IF v_res.status = 'active' THEN
                    UPDATE public.inventory_reservations
                    SET status = 'committed',
                        committed_at = v_now,
                        updated_at = v_now
                    WHERE id = v_res.id;

                    UPDATE public.products
                    SET quantity = quantity - v_res.quantity,
                        reserved_quantity = reserved_quantity - v_res.quantity,
                        updated_at = v_now
                    WHERE id = v_res.product_id;

                    PERFORM public._append_inventory_movement(
                        v_res.product_id,
                        v_res.shop_id,
                        'deduct',
                        'payment_captured',
                        -v_res.quantity,
                        -v_res.quantity,
                        v_product.quantity,
                        v_product.quantity - v_res.quantity,
                        v_product.reserved_quantity,
                        v_product.reserved_quantity - v_res.quantity,
                        'order',
                        v_order.id::TEXT,
                        v_user_id,
                        'system',
                        'order:' || v_order.id::TEXT || ':deduct:' || v_res.product_id::TEXT,
                        'Payment captured: committed reservation and deducted on-hand stock',
                        jsonb_build_object('gatewayPaymentId', p_gateway_payment_id, 'reservationId', v_res.id)
                    );
                ELSIF v_res.status IN ('released', 'expired') THEN
                    IF COALESCE(v_product.track_inventory, TRUE) = TRUE AND
                       (v_product.availability <> 'In Stock' OR v_product.available_quantity < v_res.quantity) THEN
                        RAISE EXCEPTION 'INSUFFICIENT_STOCK: Insufficient stock for % upon late payment capture.', v_product.name;
                    END IF;

                    UPDATE public.inventory_reservations
                    SET status = 'committed',
                        committed_at = v_now,
                        updated_at = v_now
                    WHERE id = v_res.id;

                    UPDATE public.products
                    SET quantity = quantity - v_res.quantity,
                        updated_at = v_now
                    WHERE id = v_res.product_id;

                    PERFORM public._append_inventory_movement(
                        v_res.product_id,
                        v_res.shop_id,
                        'deduct',
                        'late_payment_recovered',
                        -v_res.quantity,
                        0,
                        v_product.quantity,
                        v_product.quantity - v_res.quantity,
                        v_product.reserved_quantity,
                        v_product.reserved_quantity,
                        'order',
                        v_order.id::TEXT,
                        v_user_id,
                        'system',
                        'order:' || v_order.id::TEXT || ':deduct:' || v_res.product_id::TEXT,
                        'Late payment captured: re-deducted stock after prior release/expiry',
                        jsonb_build_object('gatewayPaymentId', p_gateway_payment_id, 'priorReservationStatus', v_res.status)
                    );
                END IF;
            END LOOP;
        ELSIF v_order.status = 'payment_failed' THEN
            -- Legacy fallback for pre-Phase-6 orders with no reservation records
            SELECT array_agg(so.id ORDER BY so.id ASC)
            INTO v_failed_so_ids
            FROM public.seller_orders so
            WHERE so.order_id = v_order.id
              AND so.status = 'payment_failed';

            IF v_failed_so_ids IS NOT NULL AND array_length(v_failed_so_ids, 1) > 0 THEN
                FOR v_item IN
                    SELECT oi.product_id, SUM(oi.quantity)::INTEGER AS total_qty
                    FROM public.order_items oi
                    WHERE oi.seller_order_id = ANY(v_failed_so_ids)
                      AND oi.product_id IS NOT NULL
                    GROUP BY oi.product_id
                    ORDER BY oi.product_id ASC
                LOOP
                    SELECT p.* INTO v_product
                    FROM public.products p
                    WHERE p.id = v_item.product_id
                    FOR UPDATE;

                    IF v_product.id IS NULL OR v_product.is_deleted = TRUE THEN
                        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % is no longer available for delayed capture.', v_item.product_id;
                    END IF;

                    IF v_product.availability <> 'In Stock' OR v_product.available_quantity < v_item.total_qty THEN
                        RAISE EXCEPTION 'INSUFFICIENT_STOCK: Insufficient stock for % upon late payment capture.', v_product.name;
                    END IF;

                    UPDATE public.products
                    SET quantity = quantity - v_item.total_qty,
                        updated_at = v_now
                    WHERE id = v_item.product_id;

                    PERFORM public._append_inventory_movement(
                        v_item.product_id,
                        v_product.shop_id,
                        'deduct',
                        'late_payment_recovered',
                        -v_item.total_qty,
                        0,
                        v_product.quantity,
                        v_product.quantity - v_item.total_qty,
                        v_product.reserved_quantity,
                        v_product.reserved_quantity,
                        'order',
                        v_order.id::TEXT,
                        v_user_id,
                        'system',
                        'order:' || v_order.id::TEXT || ':deduct:' || v_item.product_id::TEXT,
                        'Legacy late payment captured: deducted on-hand stock'
                    );
                END LOOP;
            END IF;
        END IF;
    END IF;

    UPDATE public.payment_attempts
    SET status = 'succeeded',
        gateway_payment_id = p_gateway_payment_id,
        payment_method = COALESCE(v_detected_method, payment_method),
        gateway_response = COALESCE(p_gateway_response, gateway_response),
        completed_at = v_now,
        updated_at = v_now
    WHERE id = v_attempt.id;

    UPDATE public.payments
    SET status = 'paid',
        gateway_payment_id = COALESCE(gateway_payment_id, p_gateway_payment_id),
        payment_method = COALESCE(v_detected_method, payment_method),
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

    INSERT INTO public.transactions (
        payment_id, payment_attempt_id, currency, gateway, gateway_transaction_id,
        type, status, amount, idempotency_key, gateway_response, notes, processed_at, created_at, updated_at
    ) VALUES (
        v_payment.id, v_attempt.id, v_payment.currency, 'razorpay', p_gateway_payment_id,
        'capture', 'succeeded', v_payment.amount, v_attempt.idempotency_key, p_gateway_response,
        v_tx_notes, v_now, v_now, v_now
    ) RETURNING id INTO v_tx_id;

    IF v_order.status IN ('cancelled', 'partially_cancelled') THEN
        UPDATE public.orders
        SET payment_status = 'paid',
            payment_method = COALESCE(v_detected_method, payment_method),
            updated_at = v_now
        WHERE id = v_order.id;

        INSERT INTO public.order_status_history (
            order_id, previous_status, new_status, changed_by, reason, created_at
        ) VALUES (
            v_order.id, v_order.status, v_order.status, v_user_id, v_order_history_reason, v_now
        );
    ELSIF v_should_advance_status THEN
        UPDATE public.orders
        SET status = 'placed',
            payment_status = 'paid',
            payment_method = COALESCE(v_detected_method, payment_method),
            updated_at = v_now
        WHERE id = v_order.id;

        UPDATE public.seller_orders
        SET status = 'placed',
            updated_at = v_now
        WHERE order_id = v_order.id
          AND status IN ('pending', 'payment_failed');

        INSERT INTO public.order_status_history (
            order_id, previous_status, new_status, changed_by, reason, created_at
        ) VALUES (
            v_order.id, v_order.status, 'placed', v_user_id, v_order_history_reason, v_now
        );
    ELSE
        IF v_order.payment_status <> 'paid' OR (v_detected_method IS NOT NULL AND v_order.payment_method IS DISTINCT FROM v_detected_method) THEN
            UPDATE public.orders
            SET payment_status = 'paid',
                payment_method = COALESCE(v_detected_method, payment_method),
                updated_at = v_now
            WHERE id = v_order.id;

            INSERT INTO public.order_status_history (
                order_id, previous_status, new_status, changed_by, reason, created_at
            ) VALUES (
                v_order.id, v_order.status, v_order.status, v_user_id, v_order_history_reason, v_now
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
        'message', 'Payment verified and placed successfully'
    );

    RETURN v_result;
END;
$$;


-- ============================================================================
-- 4. UPGRADE fail_payment_attempt_atomic (RELEASE RESERVATION)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fail_payment_attempt_atomic(
    p_payment_attempt_id UUID,
    p_failure_code TEXT,
    p_failure_message TEXT,
    p_gateway_payment_id TEXT DEFAULT NULL,
    p_record_failed_transaction BOOLEAN DEFAULT FALSE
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
    v_so RECORD;
    v_res RECORD;
    v_product RECORD;
    v_item RECORD;
    v_transitioned_so_ids UUID[] := ARRAY[]::UUID[];
    v_has_reservations BOOLEAN := FALSE;

    v_now TIMESTAMPTZ := NOW();
    v_is_stale_attempt BOOLEAN := FALSE;
    v_updated_parent_status BOOLEAN := FALSE;
    v_new_order_status TEXT;
    v_failed_tx_id UUID := NULL;
    v_tx_idempotency_key TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT pa.payment_id, p.order_id, p.user_id
    INTO v_pa_payment_id, v_order_id, v_user_id
    FROM public.payment_attempts pa
    JOIN public.payments p ON p.id = pa.payment_id
    WHERE pa.id = p_payment_attempt_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ATTEMPT_NOT_FOUND: Payment attempt % does not exist.', p_payment_attempt_id;
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id FOR UPDATE;
    SELECT * INTO v_payment FROM public.payments WHERE id = v_pa_payment_id FOR UPDATE;
    SELECT * INTO v_attempt FROM public.payment_attempts WHERE id = p_payment_attempt_id FOR UPDATE;

    IF v_attempt.status IN ('succeeded', 'failed') THEN
        IF p_record_failed_transaction AND v_attempt.status = 'failed' THEN
            SELECT t.id INTO v_failed_tx_id
            FROM public.transactions t
            WHERE t.payment_attempt_id = v_attempt.id
              AND t.status = 'failed'
            ORDER BY t.created_at DESC
            LIMIT 1;
        END IF;

        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'paymentAttemptId', v_attempt.id,
            'attemptStatus', v_attempt.status,
            'paymentStatus', v_payment.status,
            'orderPaymentStatus', v_order.payment_status,
            'orderStatus', v_order.status,
            'transactionId', v_failed_tx_id,
            'isStaleAttempt', (v_attempt.attempt_number < v_payment.attempt_number)
        );
    END IF;

    UPDATE public.payment_attempts
    SET status = 'failed',
        failure_code = p_failure_code,
        failure_message = p_failure_message,
        gateway_payment_id = COALESCE(p_gateway_payment_id, gateway_payment_id),
        completed_at = v_now,
        updated_at = v_now
    WHERE id = v_attempt.id;

    v_new_order_status := v_order.status;

    IF v_payment.status = 'paid' OR v_order.payment_status = 'paid' THEN
        v_is_stale_attempt := TRUE;
    ELSIF v_attempt.attempt_number < v_payment.attempt_number THEN
        v_is_stale_attempt := TRUE;
    ELSE
        UPDATE public.payments
        SET status = 'failed',
            failure_reason = p_failure_message,
            updated_at = v_now
        WHERE id = v_payment.id;

        IF v_order.status = 'pending_payment' THEN
            v_new_order_status := 'payment_failed';
        END IF;

        UPDATE public.orders
        SET payment_status = 'failed',
            status = v_new_order_status,
            updated_at = v_now
        WHERE id = v_order.id;

        INSERT INTO public.order_status_history (
            order_id, previous_status, new_status, changed_by, reason, created_at
        ) VALUES (
            v_order.id, v_order.status, v_new_order_status, v_user_id,
            COALESCE(p_failure_message, 'Payment failed'), v_now
        );

        IF p_record_failed_transaction AND COALESCE(v_payment.amount, 0) > 0 THEN
            v_tx_idempotency_key := COALESCE(NULLIF(TRIM(v_attempt.idempotency_key), ''), v_attempt.id::TEXT)
                || ':' || LOWER(COALESCE(NULLIF(TRIM(p_failure_code), ''), 'failed')) || '-failed';

            INSERT INTO public.transactions (
                payment_id, payment_attempt_id, currency, gateway, gateway_transaction_id,
                type, status, amount, idempotency_key, failure_code, failure_message,
                notes, processed_at, created_at, updated_at
            ) VALUES (
                v_payment.id, v_attempt.id, v_payment.currency, 'razorpay', NULL,
                'capture', 'failed', v_payment.amount, v_tx_idempotency_key, p_failure_code,
                p_failure_message, 'NO_WEBHOOK_CONFIRMATION: Transaction failed because webhook did not arrive in time',
                v_now, v_now, v_now
            )
            ON CONFLICT DO NOTHING
            RETURNING id INTO v_failed_tx_id;

            IF v_failed_tx_id IS NULL THEN
                SELECT t.id INTO v_failed_tx_id
                FROM public.transactions t
                WHERE t.payment_id = v_payment.id
                  AND t.idempotency_key = v_tx_idempotency_key
                LIMIT 1;
            END IF;
        END IF;

        IF v_new_order_status = 'payment_failed' THEN
            FOR v_so IN
                SELECT id, status
                FROM public.seller_orders
                WHERE order_id = v_order.id
                  AND status = 'pending'
                ORDER BY id ASC
                FOR UPDATE
            LOOP
                UPDATE public.seller_orders
                SET status = 'payment_failed',
                    updated_at = v_now
                WHERE id = v_so.id;

                v_transitioned_so_ids := array_append(v_transitioned_so_ids, v_so.id);

                INSERT INTO public.order_status_history (
                    seller_order_id, previous_status, new_status, changed_by, reason, created_at
                ) VALUES (
                    v_so.id, v_so.status, 'payment_failed', v_user_id,
                    COALESCE(p_failure_message, 'Payment failed'), v_now
                );
            END LOOP;

            IF array_length(v_transitioned_so_ids, 1) > 0 THEN
                SELECT EXISTS (
                    SELECT 1 FROM public.inventory_reservations WHERE order_id = v_order.id
                ) INTO v_has_reservations;

                IF v_has_reservations THEN
                    FOR v_res IN
                        SELECT ir.*
                        FROM public.inventory_reservations ir
                        WHERE ir.order_id = v_order.id
                          AND ir.status = 'active'
                        ORDER BY ir.product_id ASC
                        FOR UPDATE
                    LOOP
                        SELECT p.* INTO v_product
                        FROM public.products p
                        WHERE p.id = v_res.product_id
                        FOR UPDATE;

                        UPDATE public.inventory_reservations
                        SET status = 'released',
                            released_at = v_now,
                            release_reason = COALESCE(p_failure_message, 'Payment failed'),
                            updated_at = v_now
                        WHERE id = v_res.id;

                        UPDATE public.products
                        SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity),
                            updated_at = v_now
                        WHERE id = v_res.product_id;

                        PERFORM public._append_inventory_movement(
                            v_res.product_id,
                            v_res.shop_id,
                            'release',
                            'payment_failed',
                            0,
                            -v_res.quantity,
                            v_product.quantity,
                            v_product.quantity,
                            v_product.reserved_quantity,
                            GREATEST(0, v_product.reserved_quantity - v_res.quantity),
                            'order',
                            v_order.id::TEXT,
                            v_user_id,
                            'system',
                            'order:' || v_order.id::TEXT || ':release:' || v_res.product_id::TEXT,
                            COALESCE(p_failure_message, 'Payment failed; reservation released'),
                            jsonb_build_object('paymentAttemptId', v_attempt.id, 'failureCode', p_failure_code)
                        );
                    END LOOP;
                ELSE
                    FOR v_item IN
                        SELECT oi.product_id, SUM(oi.quantity)::INTEGER AS total_qty
                        FROM public.order_items oi
                        WHERE oi.seller_order_id = ANY(v_transitioned_so_ids)
                          AND oi.product_id IS NOT NULL
                        GROUP BY oi.product_id
                        ORDER BY oi.product_id ASC
                    LOOP
                        SELECT p.* INTO v_product
                        FROM public.products p
                        WHERE p.id = v_item.product_id
                        FOR UPDATE;

                        UPDATE public.products
                        SET quantity = quantity + v_item.total_qty,
                            updated_at = v_now
                        WHERE id = v_item.product_id;

                        PERFORM public._append_inventory_movement(
                            v_item.product_id,
                            v_product.shop_id,
                            'release',
                            'legacy_payment_failed',
                            v_item.total_qty,
                            0,
                            v_product.quantity,
                            v_product.quantity + v_item.total_qty,
                            v_product.reserved_quantity,
                            v_product.reserved_quantity,
                            'order',
                            v_order.id::TEXT,
                            v_user_id,
                            'system',
                            'order:' || v_order.id::TEXT || ':release:' || v_item.product_id::TEXT,
                            'Legacy payment failed: stock restored'
                        );
                    END LOOP;
                END IF;
            END IF;
        END IF;

        v_updated_parent_status := TRUE;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'paymentAttemptId', v_attempt.id,
        'attemptStatus', 'failed',
        'paymentStatus', CASE WHEN v_is_stale_attempt THEN v_payment.status ELSE 'failed' END,
        'orderPaymentStatus', CASE WHEN v_updated_parent_status THEN 'failed' ELSE v_order.payment_status END,
        'orderStatus', CASE WHEN v_updated_parent_status THEN v_new_order_status ELSE v_order.status END,
        'transactionId', v_failed_tx_id,
        'isStaleAttempt', v_is_stale_attempt
    );
END;
$$;


-- ============================================================================
-- 5. UPGRADE record_timeout_refund_atomic (RELEASE RESERVATION OR RESTOCK)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_timeout_refund_atomic(
    p_payment_attempt_id UUID,
    p_gateway_payment_id TEXT,
    p_gateway_refund_id TEXT,
    p_refund_status TEXT,
    p_amount NUMERIC,
    p_currency TEXT,
    p_payment_method TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT NULL,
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
    v_existing_refund_tx RECORD;
    v_so RECORD;
    v_res RECORD;
    v_product RECORD;
    v_item RECORD;
    v_transitioned_so_ids UUID[] := ARRAY[]::UUID[];
    v_has_reservations BOOLEAN := FALSE;

    v_now TIMESTAMPTZ := NOW();
    v_detected_method TEXT;
    v_reason TEXT;
    v_new_order_status TEXT;
    v_capture_tx_id UUID := NULL;
    v_refund_tx_id UUID := NULL;
    v_refund_tx_status TEXT;
    v_capture_idem_key TEXT;
    v_refund_idem_key TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'Payment could not be confirmed in time; automatic refund initiated');

    SELECT pa.payment_id, p.order_id, p.user_id
    INTO v_pa_payment_id, v_order_id, v_user_id
    FROM public.payment_attempts pa
    JOIN public.payments p ON p.id = pa.payment_id
    WHERE pa.id = p_payment_attempt_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ATTEMPT_NOT_FOUND: Payment attempt % does not exist.', p_payment_attempt_id;
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND: Parent order % does not exist.', v_order_id; END IF;

    SELECT * INTO v_payment FROM public.payments WHERE id = v_pa_payment_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND: Parent payment record % does not exist.', v_pa_payment_id; END IF;

    SELECT * INTO v_attempt FROM public.payment_attempts WHERE id = p_payment_attempt_id FOR UPDATE;

    IF UPPER(TRIM(COALESCE(p_currency, 'INR'))) <> UPPER(TRIM(v_payment.currency)) THEN
        RAISE EXCEPTION 'CURRENCY_MISMATCH: Refund currency % does not match payment currency %.', p_currency, v_payment.currency;
    END IF;

    IF ROUND(p_amount::NUMERIC) <> ROUND(v_payment.amount::NUMERIC) THEN
        RAISE EXCEPTION 'AMOUNT_MISMATCH: Refund amount % does not match payment amount %.', p_amount, v_payment.amount;
    END IF;

    SELECT * INTO v_existing_refund_tx
    FROM public.transactions
    WHERE gateway = 'razorpay'
      AND gateway_transaction_id = p_gateway_refund_id
      AND type = 'refund';

    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'orderId', v_order.id,
            'paymentId', v_payment.id,
            'paymentAttemptId', v_attempt.id,
            'transactionId', v_existing_refund_tx.id,
            'gatewayPaymentId', p_gateway_payment_id,
            'gatewayRefundId', p_gateway_refund_id,
            'paymentStatus', v_payment.status,
            'orderStatus', v_order.status,
            'paymentMethod', COALESCE(p_payment_method, v_payment.payment_method, v_order.payment_method),
            'message', 'Refund already recorded idempotently'
        );
    END IF;

    v_detected_method := COALESCE(
        NULLIF(LOWER(TRIM(p_payment_method)), ''),
        v_payment.payment_method,
        v_attempt.payment_method,
        v_order.payment_method
    );

    v_capture_idem_key := COALESCE(NULLIF(TRIM(v_attempt.idempotency_key), ''), v_attempt.id::TEXT)
        || ':capture:' || p_gateway_payment_id;

    INSERT INTO public.transactions (
        payment_id, payment_attempt_id, currency, gateway, gateway_transaction_id,
        type, status, amount, idempotency_key, gateway_response, notes, processed_at, created_at, updated_at
    ) VALUES (
        v_payment.id, v_attempt.id, v_payment.currency, 'razorpay', p_gateway_payment_id,
        'capture', 'succeeded', v_payment.amount, v_capture_idem_key, COALESCE(p_gateway_response, '{}'::JSONB),
        'Captured at gateway prior to auto-refund: ' || v_reason, v_now, v_now, v_now
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_capture_tx_id;

    IF v_capture_tx_id IS NULL THEN
        SELECT t.id INTO v_capture_tx_id
        FROM public.transactions t
        WHERE t.gateway = 'razorpay'
          AND t.gateway_transaction_id = p_gateway_payment_id
          AND t.type = 'capture'
        LIMIT 1;
    END IF;

    v_refund_tx_status := CASE
        WHEN LOWER(TRIM(COALESCE(p_refund_status, 'processed'))) IN ('processed', 'succeeded') THEN 'succeeded'
        ELSE 'pending'
    END;

    v_refund_idem_key := COALESCE(NULLIF(TRIM(v_attempt.idempotency_key), ''), v_attempt.id::TEXT)
        || ':refund:' || p_gateway_refund_id;

    INSERT INTO public.transactions (
        payment_id, payment_attempt_id, currency, gateway, gateway_transaction_id,
        type, status, amount, idempotency_key, gateway_response, notes, processed_at, created_at, updated_at
    ) VALUES (
        v_payment.id, v_attempt.id, v_payment.currency, 'razorpay', p_gateway_refund_id,
        'refund', v_refund_tx_status, v_payment.amount, v_refund_idem_key, COALESCE(p_gateway_response, '{}'::JSONB),
        v_reason, v_now, v_now, v_now
    ) RETURNING id INTO v_refund_tx_id;

    UPDATE public.payment_attempts
    SET status = 'failed',
        gateway_payment_id = COALESCE(gateway_payment_id, p_gateway_payment_id),
        payment_method = COALESCE(v_detected_method, payment_method),
        failure_code = 'WEBHOOK_TIMEOUT_REFUNDED',
        failure_message = v_reason,
        gateway_response = COALESCE(p_gateway_response, gateway_response),
        completed_at = COALESCE(completed_at, v_now),
        updated_at = v_now
    WHERE id = v_attempt.id;

    UPDATE public.payments
    SET status = 'refunded',
        gateway_payment_id = COALESCE(gateway_payment_id, p_gateway_payment_id),
        payment_method = COALESCE(v_detected_method, payment_method),
        failure_reason = v_reason,
        metadata = COALESCE(metadata, '{}'::JSONB) || jsonb_build_object(
            'auto_refund_id', p_gateway_refund_id,
            'auto_refund_status', COALESCE(p_refund_status, 'processed'),
            'auto_refund_reason', v_reason,
            'auto_refunded_at', v_now,
            'refund_required', FALSE
        ),
        updated_at = v_now
    WHERE id = v_payment.id;

    v_new_order_status := CASE
        WHEN v_order.status IN ('pending_payment', 'payment_failed') THEN 'payment_failed'
        ELSE v_order.status
    END;

    UPDATE public.orders
    SET payment_status = 'refunded',
        payment_method = COALESCE(v_detected_method, payment_method),
        status = v_new_order_status,
        updated_at = v_now
    WHERE id = v_order.id;

    INSERT INTO public.order_status_history (
        order_id, previous_status, new_status, changed_by, reason, created_at
    ) VALUES (
        v_order.id, v_order.status, v_new_order_status, v_user_id,
        v_reason || ' (Refund ID: ' || p_gateway_refund_id || ')', v_now
    );

    IF v_new_order_status = 'payment_failed' THEN
        FOR v_so IN
            SELECT id, status
            FROM public.seller_orders
            WHERE order_id = v_order.id
              AND status = 'pending'
            ORDER BY id ASC
            FOR UPDATE
        LOOP
            UPDATE public.seller_orders
            SET status = 'payment_failed',
                updated_at = v_now
            WHERE id = v_so.id;

            v_transitioned_so_ids := array_append(v_transitioned_so_ids, v_so.id);

            INSERT INTO public.order_status_history (
                seller_order_id, previous_status, new_status, changed_by, reason, created_at
            ) VALUES (
                v_so.id, v_so.status, 'payment_failed', v_user_id, v_reason, v_now
            );
        END LOOP;

        IF array_length(v_transitioned_so_ids, 1) > 0 THEN
            SELECT EXISTS (
                SELECT 1 FROM public.inventory_reservations WHERE order_id = v_order.id
            ) INTO v_has_reservations;

            IF v_has_reservations THEN
                FOR v_res IN
                    SELECT ir.*
                    FROM public.inventory_reservations ir
                    WHERE ir.order_id = v_order.id
                    ORDER BY ir.product_id ASC
                    FOR UPDATE
                LOOP
                    SELECT p.* INTO v_product
                    FROM public.products p
                    WHERE p.id = v_res.product_id
                    FOR UPDATE;

                    IF v_res.status = 'active' THEN
                        UPDATE public.inventory_reservations
                        SET status = 'released',
                            released_at = v_now,
                            release_reason = v_reason,
                            updated_at = v_now
                        WHERE id = v_res.id;

                        UPDATE public.products
                        SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity),
                            updated_at = v_now
                        WHERE id = v_res.product_id;

                        PERFORM public._append_inventory_movement(
                            v_res.product_id,
                            v_res.shop_id,
                            'release',
                            'timeout_auto_refund',
                            0,
                            -v_res.quantity,
                            v_product.quantity,
                            v_product.quantity,
                            v_product.reserved_quantity,
                            GREATEST(0, v_product.reserved_quantity - v_res.quantity),
                            'refund',
                            p_gateway_refund_id,
                            v_user_id,
                            'system',
                            'timeout_refund:' || v_order.id::TEXT || ':release:' || v_res.product_id::TEXT,
                            v_reason
                        );
                    ELSIF v_res.status = 'committed' THEN
                        UPDATE public.inventory_reservations
                        SET status = 'released',
                            released_at = v_now,
                            release_reason = v_reason,
                            updated_at = v_now
                        WHERE id = v_res.id;

                        UPDATE public.products
                        SET quantity = quantity + v_res.quantity,
                            updated_at = v_now
                        WHERE id = v_res.product_id;

                        PERFORM public._append_inventory_movement(
                            v_res.product_id,
                            v_res.shop_id,
                            'refund_restock',
                            'timeout_auto_refund',
                            v_res.quantity,
                            0,
                            v_product.quantity,
                            v_product.quantity + v_res.quantity,
                            v_product.reserved_quantity,
                            v_product.reserved_quantity,
                            'refund',
                            p_gateway_refund_id,
                            v_user_id,
                            'system',
                            'timeout_refund:' || v_order.id::TEXT || ':restock:' || v_res.product_id::TEXT,
                            v_reason
                        );
                    END IF;
                END LOOP;
            ELSE
                FOR v_item IN
                    SELECT oi.product_id, SUM(oi.quantity)::INTEGER AS total_qty
                    FROM public.order_items oi
                    WHERE oi.seller_order_id = ANY(v_transitioned_so_ids)
                      AND oi.product_id IS NOT NULL
                    GROUP BY oi.product_id
                    ORDER BY oi.product_id ASC
                LOOP
                    SELECT p.* INTO v_product
                    FROM public.products p
                    WHERE p.id = v_item.product_id
                    FOR UPDATE;

                    UPDATE public.products
                    SET quantity = quantity + v_item.total_qty,
                        updated_at = v_now
                    WHERE id = v_item.product_id;

                    PERFORM public._append_inventory_movement(
                        v_item.product_id,
                        v_product.shop_id,
                        'refund_restock',
                        'legacy_timeout_auto_refund',
                        v_item.total_qty,
                        0,
                        v_product.quantity,
                        v_product.quantity + v_item.total_qty,
                        v_product.reserved_quantity,
                        v_product.reserved_quantity,
                        'refund',
                        p_gateway_refund_id,
                        v_user_id,
                        'system',
                        'timeout_refund:' || v_order.id::TEXT || ':restock:' || v_item.product_id::TEXT,
                        v_reason
                    );
                END LOOP;
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'orderId', v_order.id,
        'paymentId', v_payment.id,
        'paymentAttemptId', v_attempt.id,
        'transactionId', v_refund_tx_id,
        'captureTransactionId', v_capture_tx_id,
        'gatewayPaymentId', p_gateway_payment_id,
        'gatewayRefundId', p_gateway_refund_id,
        'paymentStatus', 'refunded',
        'orderStatus', v_new_order_status,
        'paymentMethod', v_detected_method,
        'message', 'Captured payment refunded cleanly'
    );
END;
$$;


-- ============================================================================
-- 6. UPGRADE cancel_order_atomic (RELEASE RESERVATION OR RESTOCK DEDUCTED)
-- ============================================================================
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
    v_res RECORD;
    v_product RECORD;
    v_restock_so_ids UUID[] := ARRAY[]::UUID[];
    v_has_shipped_or_fulfilled BOOLEAN := FALSE;
    v_result JSONB;
    v_reason TEXT;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'Order cancelled');

    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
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
        updated_at = v_now
    WHERE id = p_order_id;

    INSERT INTO public.order_status_history (
        order_id, previous_status, new_status, changed_by, reason
    ) VALUES (
        p_order_id, v_order.status, 'cancelled', p_user_id, v_reason
    );

    FOR v_so IN
        SELECT id, status, shop_id
        FROM public.seller_orders
        WHERE order_id = p_order_id
          AND status IN ('pending', 'payment_failed', 'placed', 'accepted', 'processing', 'packed', 'ready_for_pickup')
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        UPDATE public.seller_orders
        SET status = 'cancelled',
            updated_at = v_now
        WHERE id = v_so.id;

        IF v_so.status <> 'payment_failed' THEN
            v_restock_so_ids := array_append(v_restock_so_ids, v_so.id);
        END IF;

        INSERT INTO public.order_status_history (
            seller_order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            v_so.id, v_so.status, 'cancelled', p_user_id, v_reason
        );
    END LOOP;

    IF array_length(v_restock_so_ids, 1) > 0 THEN
        FOR v_item IN
            SELECT
                oi.id AS order_item_id,
                oi.seller_order_id,
                oi.product_id,
                (oi.quantity - oi.restocked_quantity)::INTEGER AS qty_to_restore,
                so.shop_id
            FROM public.order_items oi
            JOIN public.seller_orders so ON so.id = oi.seller_order_id
            WHERE oi.seller_order_id = ANY(v_restock_so_ids)
              AND oi.product_id IS NOT NULL
              AND (oi.quantity - oi.restocked_quantity) > 0
            ORDER BY oi.product_id ASC, oi.id ASC
        LOOP
            SELECT p.* INTO v_product
            FROM public.products p
            WHERE p.id = v_item.product_id
            FOR UPDATE;

            IF v_product.id IS NULL OR COALESCE(v_product.track_inventory, TRUE) = FALSE THEN
                CONTINUE;
            END IF;

            SELECT * INTO v_res
            FROM public.inventory_reservations
            WHERE order_id = p_order_id
              AND product_id = v_item.product_id
            FOR UPDATE;

            IF FOUND AND v_res.status = 'active' THEN
                UPDATE public.inventory_reservations
                SET status = 'released',
                    released_at = v_now,
                    release_reason = v_reason,
                    updated_at = v_now
                WHERE id = v_res.id;

                UPDATE public.products
                SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity),
                    updated_at = v_now
                WHERE id = v_item.product_id;

                UPDATE public.order_items
                SET restocked_quantity = quantity
                WHERE id = v_item.order_item_id;

                PERFORM public._append_inventory_movement(
                    v_item.product_id,
                    v_item.shop_id,
                    'release',
                    'order_cancelled',
                    0,
                    -v_res.quantity,
                    v_product.quantity,
                    v_product.quantity,
                    v_product.reserved_quantity,
                    GREATEST(0, v_product.reserved_quantity - v_res.quantity),
                    'order',
                    p_order_id::TEXT,
                    p_user_id,
                    p_user_role,
                    'cancel:' || v_item.seller_order_id::TEXT || ':release:' || v_item.product_id::TEXT,
                    v_reason
                );
            ELSE
                UPDATE public.products
                SET quantity = quantity + v_item.qty_to_restore,
                    updated_at = v_now
                WHERE id = v_item.product_id;

                UPDATE public.order_items
                SET restocked_quantity = quantity
                WHERE id = v_item.order_item_id;

                PERFORM public._append_inventory_movement(
                    v_item.product_id,
                    v_item.shop_id,
                    'cancel_restock',
                    'order_cancelled',
                    v_item.qty_to_restore,
                    0,
                    v_product.quantity,
                    v_product.quantity + v_item.qty_to_restore,
                    v_product.reserved_quantity,
                    v_product.reserved_quantity,
                    'order',
                    p_order_id::TEXT,
                    p_user_id,
                    p_user_role,
                    'cancel:' || v_item.seller_order_id::TEXT || ':restock:' || v_item.product_id::TEXT,
                    v_reason
                );
            END IF;
        END LOOP;
    END IF;

    SELECT jsonb_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'userId', o.user_id,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'paymentMethod', o.payment_method,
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
                    'paymentStatus', o.payment_status,
                    'paymentMethod', o.payment_method,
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


-- ============================================================================
-- 7. UPGRADE update_seller_order_status_atomic (RESERVATION & RESTOCK LEDGER)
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
    v_order_id UUID;
    v_parent RECORD;
    v_so RECORD;
    v_item RECORD;
    v_res RECORD;
    v_product RECORD;
    v_is_valid_transition BOOLEAN := FALSE;
    v_new_parent_status TEXT;
    v_trimmed_reason TEXT;
    v_now TIMESTAMPTZ := NOW();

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

    SELECT * INTO v_parent FROM public.orders WHERE id = v_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Parent order % does not exist.', v_order_id;
    END IF;

    SELECT * INTO v_so FROM public.seller_orders WHERE id = p_seller_order_id FOR UPDATE;

    IF p_user_role <> 'admin' AND v_so.seller_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to update this seller order.';
    END IF;

    IF v_so.status = 'payment_failed' OR v_parent.status IN ('pending_payment', 'payment_failed') THEN
        RAISE EXCEPTION 'PAYMENT_REQUIRED: Unpaid or payment-failed online orders cannot be accepted or processed by shopkeepers.';
    END IF;

    IF v_parent.payment_method IS DISTINCT FROM 'cod' AND v_parent.payment_status <> 'paid' THEN
        RAISE EXCEPTION 'PAYMENT_REQUIRED: Online payment order has not been settled (payment_status=%) and cannot be processed.',
            v_parent.payment_status;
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
            'paymentMethod', v_parent.payment_method,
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

    IF v_so.status IN ('cancelled', 'rejected', 'returned', 'payment_failed') THEN
        RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Seller order % is in terminal state % and cannot be transitioned to %.',
            p_seller_order_id, v_so.status, p_new_status;
    END IF;

    IF p_new_status = 'rejected' AND v_trimmed_reason IS NULL THEN
        RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: A rejection reason is required when rejecting an order.';
    END IF;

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
        accepted_at = CASE WHEN p_new_status = 'accepted' THEN COALESCE(accepted_at, v_now) ELSE accepted_at END,
        packed_at = CASE WHEN p_new_status = 'packed' THEN COALESCE(packed_at, v_now) ELSE packed_at END,
        ready_for_pickup_at = CASE WHEN p_new_status = 'ready_for_pickup' THEN COALESCE(ready_for_pickup_at, v_now) ELSE ready_for_pickup_at END,
        rejected_at = CASE WHEN p_new_status = 'rejected' THEN COALESCE(rejected_at, v_now) ELSE rejected_at END,
        updated_at = v_now
    WHERE id = p_seller_order_id;

    INSERT INTO public.order_status_history (
        seller_order_id, previous_status, new_status, changed_by, reason
    ) VALUES (
        p_seller_order_id, v_so.status, p_new_status, p_user_id,
        COALESCE(v_trimmed_reason, 'Status updated by seller to ' || p_new_status)
    );

    IF p_new_status IN ('cancelled', 'rejected') THEN
        FOR v_item IN
            SELECT
                oi.id AS order_item_id,
                oi.product_id,
                (oi.quantity - oi.restocked_quantity)::INTEGER AS qty_to_restore
            FROM public.order_items oi
            WHERE oi.seller_order_id = p_seller_order_id
              AND oi.product_id IS NOT NULL
              AND (oi.quantity - oi.restocked_quantity) > 0
            ORDER BY oi.product_id ASC, oi.id ASC
        LOOP
            SELECT p.* INTO v_product
            FROM public.products p
            WHERE p.id = v_item.product_id
            FOR UPDATE;

            IF v_product.id IS NULL OR COALESCE(v_product.track_inventory, TRUE) = FALSE THEN
                CONTINUE;
            END IF;

            SELECT * INTO v_res
            FROM public.inventory_reservations
            WHERE order_id = v_order_id
              AND product_id = v_item.product_id
            FOR UPDATE;

            IF FOUND AND v_res.status = 'active' THEN
                UPDATE public.inventory_reservations
                SET status = 'released',
                    released_at = v_now,
                    release_reason = COALESCE(v_trimmed_reason, 'Seller ' || p_new_status),
                    updated_at = v_now
                WHERE id = v_res.id;

                UPDATE public.products
                SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity),
                    updated_at = v_now
                WHERE id = v_item.product_id;

                UPDATE public.order_items
                SET restocked_quantity = quantity
                WHERE id = v_item.order_item_id;

                PERFORM public._append_inventory_movement(
                    v_item.product_id,
                    v_so.shop_id,
                    'release',
                    'seller_' || p_new_status,
                    0,
                    -v_res.quantity,
                    v_product.quantity,
                    v_product.quantity,
                    v_product.reserved_quantity,
                    GREATEST(0, v_product.reserved_quantity - v_res.quantity),
                    'seller_order',
                    p_seller_order_id::TEXT,
                    p_user_id,
                    p_user_role,
                    'seller_' || p_new_status || ':' || p_seller_order_id::TEXT || ':release:' || v_item.product_id::TEXT,
                    COALESCE(v_trimmed_reason, 'Seller ' || p_new_status)
                );
            ELSE
                UPDATE public.products
                SET quantity = quantity + v_item.qty_to_restore,
                    updated_at = v_now
                WHERE id = v_item.product_id;

                UPDATE public.order_items
                SET restocked_quantity = quantity
                WHERE id = v_item.order_item_id;

                PERFORM public._append_inventory_movement(
                    v_item.product_id,
                    v_so.shop_id,
                    'cancel_restock',
                    'seller_' || p_new_status,
                    v_item.qty_to_restore,
                    0,
                    v_product.quantity,
                    v_product.quantity + v_item.qty_to_restore,
                    v_product.reserved_quantity,
                    v_product.reserved_quantity,
                    'seller_order',
                    p_seller_order_id::TEXT,
                    p_user_id,
                    p_user_role,
                    'seller_' || p_new_status || ':' || p_seller_order_id::TEXT || ':restock:' || v_item.product_id::TEXT,
                    COALESCE(v_trimmed_reason, 'Seller ' || p_new_status)
                );
            END IF;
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
        v_total_so, v_delivered_so, v_shipped_so, v_cancelled_or_rejected_so,
        v_processing_so, v_placed_or_accepted_so, v_pending_so, v_returned_so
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
        WHERE id = v_order_id;

        INSERT INTO public.order_status_history (
            order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            v_order_id, v_parent.status, v_new_parent_status, p_user_id,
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
        'paymentMethod', v_parent.payment_method,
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


-- ============================================================================
-- 8. NEW RPC: adjust_inventory_atomic (IDEMPOTENT SINGLE-PRODUCT ADJUSTMENT)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.adjust_inventory_atomic(
    p_product_id UUID,
    p_mode TEXT,
    p_value INTEGER,
    p_reason TEXT,
    p_actor_id UUID,
    p_actor_role TEXT,
    p_idempotency_key TEXT,
    p_notes TEXT DEFAULT NULL,
    p_low_stock_threshold INTEGER DEFAULT NULL,
    p_movement_type TEXT DEFAULT 'manual_adjustment',
    p_reference_type TEXT DEFAULT 'adjustment',
    p_reference_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_existing RECORD;
    v_product RECORD;
    v_mode TEXT;
    v_new_qty INTEGER;
    v_delta INTEGER;
    v_threshold INTEGER;
    v_movement_id UUID;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_mode := LOWER(TRIM(COALESCE(p_mode, '')));
    IF v_mode NOT IN ('delta', 'set') THEN
        RAISE EXCEPTION 'INVALID_ADJUSTMENT_MODE: Mode must be delta or set.';
    END IF;

    IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
        SELECT * INTO v_existing
        FROM public.inventory_movements
        WHERE idempotency_key = TRIM(p_idempotency_key);

        IF FOUND THEN
            SELECT p.* INTO v_product FROM public.products p WHERE p.id = p_product_id;
            RETURN jsonb_build_object(
                'isIdempotentReplay', TRUE,
                'movementId', v_existing.id,
                'productId', v_existing.product_id,
                'quantity', COALESCE(v_product.quantity, v_existing.quantity_after),
                'reservedQuantity', COALESCE(v_product.reserved_quantity, v_existing.reserved_after),
                'availableQuantity', COALESCE(v_product.available_quantity, v_existing.available_after),
                'lowStockThreshold', COALESCE(v_product.low_stock_threshold, 5),
                'availability', COALESCE(v_product.availability, 'Out of Stock'),
                'crossedLowStock', FALSE,
                'crossedOutOfStock', FALSE
            );
        END IF;
    END IF;

    SELECT p.* INTO v_product
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;

    IF NOT FOUND OR v_product.is_deleted = TRUE THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % does not exist or has been deleted.', p_product_id;
    END IF;

    IF p_actor_role NOT IN ('admin', 'system') AND v_product.owner_id <> p_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to adjust stock for this product.';
    END IF;

    IF v_mode = 'set' THEN
        IF p_value < 0 THEN
            RAISE EXCEPTION 'INVALID_QUANTITY: Stock quantity cannot be negative.';
        END IF;
        v_new_qty := p_value;
    ELSE
        v_new_qty := v_product.quantity + p_value;
        IF v_new_qty < 0 THEN
            RAISE EXCEPTION 'INSUFFICIENT_STOCK: Resulting stock quantity cannot be negative (current: %, delta: %).',
                v_product.quantity, p_value;
        END IF;
    END IF;

    IF v_new_qty < v_product.reserved_quantity THEN
        RAISE EXCEPTION 'CONFLICT_RESERVED_STOCK: Cannot reduce stock to % because % units are currently reserved for active checkouts.',
            v_new_qty, v_product.reserved_quantity;
    END IF;

    v_delta := v_new_qty - v_product.quantity;
    v_threshold := COALESCE(p_low_stock_threshold, v_product.low_stock_threshold, 5);
    IF v_threshold < 0 THEN
        RAISE EXCEPTION 'INVALID_THRESHOLD: Low-stock threshold cannot be negative.';
    END IF;

    UPDATE public.products
    SET quantity = v_new_qty,
        low_stock_threshold = v_threshold,
        updated_at = v_now
    WHERE id = p_product_id
    RETURNING * INTO v_product;

    v_movement_id := public._append_inventory_movement(
        p_product_id,
        v_product.shop_id,
        COALESCE(NULLIF(TRIM(p_movement_type), ''), 'manual_adjustment'),
        COALESCE(NULLIF(TRIM(p_reason), ''), 'manual_adjustment'),
        v_delta,
        0,
        v_new_qty - v_delta,
        v_product.quantity,
        v_product.reserved_quantity,
        v_product.reserved_quantity,
        p_reference_type,
        COALESCE(p_reference_id, p_product_id::TEXT),
        p_actor_id,
        p_actor_role,
        NULLIF(TRIM(p_idempotency_key), ''),
        p_notes,
        jsonb_build_object('mode', v_mode, 'inputValue', p_value, 'lowStockThreshold', v_threshold)
    );

    RETURN jsonb_build_object(
        'isIdempotentReplay', FALSE,
        'movementId', v_movement_id,
        'productId', v_product.id,
        'productName', v_product.name,
        'ownerId', v_product.owner_id,
        'shopId', v_product.shop_id,
        'quantity', v_product.quantity,
        'reservedQuantity', v_product.reserved_quantity,
        'availableQuantity', v_product.available_quantity,
        'lowStockThreshold', v_product.low_stock_threshold,
        'availability', v_product.availability,
        'quantityDelta', v_delta,
        'crossedLowStock', (v_product.available_quantity <= v_product.low_stock_threshold),
        'crossedOutOfStock', (v_product.available_quantity <= 0)
    );
END;
$$;


-- ============================================================================
-- 9. NEW RPC: bulk_adjust_inventory_atomic (DEADLOCK-FREE BATCH UPDATES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.bulk_adjust_inventory_atomic(
    p_items JSONB,
    p_actor_id UUID,
    p_actor_role TEXT,
    p_idempotency_key TEXT,
    p_reason TEXT DEFAULT 'bulk_update',
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item RECORD;
    v_res JSONB;
    v_results JSONB := '[]'::JSONB;
    v_updated_count INTEGER := 0;
    v_replayed_count INTEGER := 0;
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'INVALID_BULK_PAYLOAD: items must be a non-empty JSON array.';
    END IF;

    IF jsonb_array_length(p_items) > 200 THEN
        RAISE EXCEPTION 'BULK_LIMIT_EXCEEDED: Maximum 200 items allowed per bulk stock update.';
    END IF;

    IF p_idempotency_key IS NULL OR TRIM(p_idempotency_key) = '' THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED: Idempotency key is required for bulk updates.';
    END IF;

    -- Lock and process items in deterministic ascending product_id order
    FOR v_item IN
        SELECT
            (elem->>'productId')::UUID AS product_id,
            LOWER(TRIM(COALESCE(elem->>'mode', 'set'))) AS mode,
            (elem->>'value')::INTEGER AS value,
            NULLIF(TRIM(elem->>'reason'), '') AS item_reason,
            NULLIF(TRIM(elem->>'notes'), '') AS item_notes,
            CASE WHEN elem ? 'lowStockThreshold' AND elem->>'lowStockThreshold' IS NOT NULL
                 THEN (elem->>'lowStockThreshold')::INTEGER
                 ELSE NULL
            END AS low_stock_threshold
        FROM jsonb_array_elements(p_items) AS elem
        ORDER BY (elem->>'productId')::UUID ASC
    LOOP
        v_res := public.adjust_inventory_atomic(
            v_item.product_id,
            v_item.mode,
            v_item.value,
            COALESCE(v_item.item_reason, p_reason, 'bulk_update'),
            p_actor_id,
            p_actor_role,
            TRIM(p_idempotency_key) || ':' || v_item.product_id::TEXT,
            COALESCE(v_item.item_notes, p_notes),
            v_item.low_stock_threshold,
            'bulk_update',
            'bulk_batch',
            TRIM(p_idempotency_key)
        );

        IF COALESCE((v_res->>'isIdempotentReplay')::BOOLEAN, FALSE) THEN
            v_replayed_count := v_replayed_count + 1;
        ELSE
            v_updated_count := v_updated_count + 1;
        END IF;

        v_results := v_results || jsonb_build_array(v_res);
    END LOOP;

    RETURN jsonb_build_object(
        'success', TRUE,
        'updatedCount', v_updated_count,
        'replayedCount', v_replayed_count,
        'isIdempotentReplay', (v_updated_count = 0 AND v_replayed_count > 0),
        'items', v_results
    );
END;
$$;


-- ============================================================================
-- 10. NEW RPC: expire_inventory_reservations_atomic (WORKER BATCH EXPIRY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.expire_inventory_reservations_atomic(
    p_batch_limit INTEGER DEFAULT 100
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order_rec RECORD;
    v_order RECORD;
    v_payment RECORD;
    v_res RECORD;
    v_product RECORD;
    v_so RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_expired_orders UUID[] := ARRAY[]::UUID[];
    v_expired_count INTEGER := 0;
BEGIN
    SET LOCAL lock_timeout = '5s';

    FOR v_order_rec IN
        SELECT DISTINCT ir.order_id
        FROM public.inventory_reservations ir
        WHERE ir.status = 'active'
          AND ir.expires_at <= v_now
        ORDER BY ir.order_id ASC
        LIMIT GREATEST(1, LEAST(COALESCE(p_batch_limit, 100), 500))
    LOOP
        -- Lock parent order with SKIP LOCKED to avoid blocking active checkout/webhook flows
        SELECT * INTO v_order
        FROM public.orders
        WHERE id = v_order_rec.order_id
        FOR UPDATE SKIP LOCKED;

        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        SELECT * INTO v_payment
        FROM public.payments
        WHERE order_id = v_order.id
        FOR UPDATE;

        -- If payment was already paid, commit reservations instead of expiring them
        IF v_order.payment_status = 'paid' OR (v_payment.id IS NOT NULL AND v_payment.status = 'paid') THEN
            FOR v_res IN
                SELECT ir.*
                FROM public.inventory_reservations ir
                WHERE ir.order_id = v_order.id
                  AND ir.status = 'active'
                ORDER BY ir.product_id ASC
                FOR UPDATE
            LOOP
                SELECT p.* INTO v_product FROM public.products p WHERE p.id = v_res.product_id FOR UPDATE;
                UPDATE public.inventory_reservations
                SET status = 'committed', committed_at = v_now, updated_at = v_now
                WHERE id = v_res.id;

                UPDATE public.products
                SET quantity = quantity - v_res.quantity,
                    reserved_quantity = reserved_quantity - v_res.quantity,
                    updated_at = v_now
                WHERE id = v_res.product_id;

                PERFORM public._append_inventory_movement(
                    v_res.product_id, v_res.shop_id, 'deduct', 'paid_reservation_reconciled',
                    -v_res.quantity, -v_res.quantity,
                    v_product.quantity, v_product.quantity - v_res.quantity,
                    v_product.reserved_quantity, v_product.reserved_quantity - v_res.quantity,
                    'order', v_order.id::TEXT, v_order.user_id, 'system',
                    'order:' || v_order.id::TEXT || ':deduct:' || v_res.product_id::TEXT,
                    'Paid order reservation committed during expiry sweep'
                );
            END LOOP;
            CONTINUE;
        END IF;

        -- Expire active reservations in deterministic product_id order
        FOR v_res IN
            SELECT ir.*
            FROM public.inventory_reservations ir
            WHERE ir.order_id = v_order.id
              AND ir.status = 'active'
              AND ir.expires_at <= v_now
            ORDER BY ir.product_id ASC
            FOR UPDATE
        LOOP
            SELECT p.* INTO v_product
            FROM public.products p
            WHERE p.id = v_res.product_id
            FOR UPDATE;

            UPDATE public.inventory_reservations
            SET status = 'expired',
                released_at = v_now,
                release_reason = 'Reservation TTL expired before payment confirmation',
                updated_at = v_now
            WHERE id = v_res.id;

            UPDATE public.products
            SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity),
                updated_at = v_now
            WHERE id = v_res.product_id;

            PERFORM public._append_inventory_movement(
                v_res.product_id,
                v_res.shop_id,
                'expire',
                'reservation_ttl_expired',
                0,
                -v_res.quantity,
                v_product.quantity,
                v_product.quantity,
                v_product.reserved_quantity,
                GREATEST(0, v_product.reserved_quantity - v_res.quantity),
                'order',
                v_order.id::TEXT,
                v_order.user_id,
                'system',
                'order:' || v_order.id::TEXT || ':expire:' || v_res.product_id::TEXT,
                'Checkout reservation expired automatically',
                jsonb_build_object('reservationId', v_res.id, 'expiresAt', v_res.expires_at)
            );

            v_expired_count := v_expired_count + 1;
        END LOOP;

        -- Transition unpaid pending_payment order & pending sub-orders to payment_failed
        IF v_order.status = 'pending_payment' AND v_order.payment_status IN ('unpaid', 'failed') THEN
            IF v_payment.id IS NOT NULL AND v_payment.status IN ('pending', 'processing', 'authorized') THEN
                UPDATE public.payments
                SET status = 'failed',
                    failure_reason = 'Reservation expired without payment confirmation',
                    updated_at = v_now
                WHERE id = v_payment.id;

                UPDATE public.payment_attempts
                SET status = 'expired',
                    failure_code = 'RESERVATION_EXPIRED',
                    failure_message = 'Checkout reservation expired',
                    completed_at = COALESCE(completed_at, v_now),
                    updated_at = v_now
                WHERE payment_id = v_payment.id
                  AND status IN ('created', 'initiated', 'authorized');
            END IF;

            UPDATE public.orders
            SET status = 'payment_failed',
                payment_status = 'failed',
                updated_at = v_now
            WHERE id = v_order.id;

            INSERT INTO public.order_status_history (
                order_id, previous_status, new_status, changed_by, reason, created_at
            ) VALUES (
                v_order.id, v_order.status, 'payment_failed', v_order.user_id,
                'Checkout inventory reservation expired before payment completion', v_now
            );

            FOR v_so IN
                SELECT id, status
                FROM public.seller_orders
                WHERE order_id = v_order.id
                  AND status = 'pending'
                ORDER BY id ASC
                FOR UPDATE
            LOOP
                UPDATE public.seller_orders
                SET status = 'payment_failed',
                    updated_at = v_now
                WHERE id = v_so.id;

                INSERT INTO public.order_status_history (
                    seller_order_id, previous_status, new_status, changed_by, reason, created_at
                ) VALUES (
                    v_so.id, v_so.status, 'payment_failed', v_order.user_id,
                    'Checkout inventory reservation expired', v_now
                );
            END LOOP;

            v_expired_orders := array_append(v_expired_orders, v_order.id);
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', TRUE,
        'expiredReservations', v_expired_count,
        'expiredOrderIds', to_jsonb(v_expired_orders)
    );
END;
$$;


-- ============================================================================
-- 11. NEW RPC: restock_order_refund_atomic (ORDER/SELLER/PARTIAL REFUNDS & RETURNS)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.restock_order_refund_atomic(
    p_order_id UUID,
    p_seller_order_id UUID DEFAULT NULL,
    p_items JSONB DEFAULT NULL,
    p_restock BOOLEAN DEFAULT TRUE,
    p_refund_reference TEXT DEFAULT NULL,
    p_refund_amount BIGINT DEFAULT NULL,
    p_reason TEXT DEFAULT NULL,
    p_actor_id UUID DEFAULT NULL,
    p_actor_role TEXT DEFAULT 'admin',
    p_idempotency_key TEXT DEFAULT NULL,
    p_movement_type TEXT DEFAULT 'refund_restock'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
    v_payment RECORD;
    v_item RECORD;
    v_product RECORD;
    v_res RECORD;
    v_req_item RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_reason TEXT;
    v_idem_key TEXT;
    v_movement_type TEXT;
    v_qty_to_refund INTEGER;
    v_total_refunded_items INTEGER := 0;
    v_total_restocked_units INTEGER := 0;
    v_all_items_refunded BOOLEAN := FALSE;
    v_new_payment_status TEXT;
    v_tx_id UUID := NULL;
    v_items_processed JSONB := '[]'::JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'Order refunded');
    v_movement_type := CASE
        WHEN p_movement_type IN ('refund_restock', 'return_restock') THEN p_movement_type
        ELSE 'refund_restock'
    END;
    v_idem_key := COALESCE(
        NULLIF(TRIM(p_idempotency_key), ''),
        'refund:' || p_order_id::TEXT || ':' || COALESCE(p_refund_reference, COALESCE(p_seller_order_id::TEXT, 'full'))
    );

    -- Check idempotent replay in inventory_movements
    IF EXISTS (
        SELECT 1 FROM public.inventory_movements
        WHERE idempotency_key LIKE v_idem_key || ':%'
    ) THEN
        SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'orderId', p_order_id,
            'paymentStatus', v_order.payment_status,
            'orderStatus', v_order.status,
            'restockedUnits', 0
        );
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    SELECT * INTO v_payment FROM public.payments WHERE order_id = p_order_id FOR UPDATE;

    -- Determine target order_items (either explicit p_items array or all un-refunded items in order/seller_order)
    IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0 THEN
        FOR v_req_item IN
            SELECT
                (elem->>'orderItemId')::UUID AS order_item_id,
                COALESCE((elem->>'quantity')::INTEGER, 0) AS req_qty
            FROM jsonb_array_elements(p_items) AS elem
            ORDER BY (elem->>'orderItemId')::UUID ASC
        LOOP
            SELECT oi.*, so.shop_id, so.status AS so_status
            INTO v_item
            FROM public.order_items oi
            JOIN public.seller_orders so ON so.id = oi.seller_order_id
            WHERE oi.id = v_req_item.order_item_id
              AND so.order_id = p_order_id
              AND (p_seller_order_id IS NULL OR so.id = p_seller_order_id)
            FOR UPDATE OF oi;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'ORDER_ITEM_NOT_FOUND: Order item % not found in order %.', v_req_item.order_item_id, p_order_id;
            END IF;

            v_qty_to_refund := LEAST(v_req_item.req_qty, v_item.quantity - v_item.refunded_quantity);
            IF v_req_item.req_qty <= 0 OR v_qty_to_refund <= 0 THEN
                RAISE EXCEPTION 'INVALID_REFUND_QUANTITY: Requested refund quantity % exceeds refundable remaining quantity % for item %.',
                    v_req_item.req_qty, (v_item.quantity - v_item.refunded_quantity), v_item.id;
            END IF;

            UPDATE public.order_items
            SET refunded_quantity = refunded_quantity + v_qty_to_refund,
                restocked_quantity = CASE
                    WHEN p_restock THEN LEAST(quantity, restocked_quantity + v_qty_to_refund)
                    ELSE restocked_quantity
                END
            WHERE id = v_item.id;

            v_total_refunded_items := v_total_refunded_items + v_qty_to_refund;

            IF p_restock AND v_item.product_id IS NOT NULL AND (v_item.quantity - v_item.restocked_quantity) > 0 THEN
                SELECT p.* INTO v_product FROM public.products p WHERE p.id = v_item.product_id FOR UPDATE;
                IF FOUND AND COALESCE(v_product.track_inventory, TRUE) = TRUE THEN
                    SELECT * INTO v_res
                    FROM public.inventory_reservations
                    WHERE order_id = p_order_id AND product_id = v_item.product_id
                    FOR UPDATE;

                    IF FOUND AND v_res.status = 'active' THEN
                        UPDATE public.inventory_reservations
                        SET status = 'released', released_at = v_now, release_reason = v_reason, updated_at = v_now
                        WHERE id = v_res.id;

                        UPDATE public.products
                        SET reserved_quantity = GREATEST(0, reserved_quantity - LEAST(v_qty_to_refund, v_res.quantity)),
                            updated_at = v_now
                        WHERE id = v_item.product_id;

                        PERFORM public._append_inventory_movement(
                            v_item.product_id, v_item.shop_id, 'release', v_reason,
                            0, -LEAST(v_qty_to_refund, v_res.quantity),
                            v_product.quantity, v_product.quantity,
                            v_product.reserved_quantity, GREATEST(0, v_product.reserved_quantity - LEAST(v_qty_to_refund, v_res.quantity)),
                            'refund', COALESCE(p_refund_reference, p_order_id::TEXT),
                            p_actor_id, p_actor_role,
                            v_idem_key || ':item:' || v_item.id::TEXT,
                            v_reason
                        );
                    ELSE
                        UPDATE public.products
                        SET quantity = quantity + v_qty_to_refund,
                            updated_at = v_now
                        WHERE id = v_item.product_id;

                        PERFORM public._append_inventory_movement(
                            v_item.product_id, v_item.shop_id, v_movement_type, v_reason,
                            v_qty_to_refund, 0,
                            v_product.quantity, v_product.quantity + v_qty_to_refund,
                            v_product.reserved_quantity, v_product.reserved_quantity,
                            'refund', COALESCE(p_refund_reference, p_order_id::TEXT),
                            p_actor_id, p_actor_role,
                            v_idem_key || ':item:' || v_item.id::TEXT,
                            v_reason
                        );
                    END IF;

                    v_total_restocked_units := v_total_restocked_units + v_qty_to_refund;
                END IF;
            END IF;

            v_items_processed := v_items_processed || jsonb_build_array(
                jsonb_build_object('orderItemId', v_item.id, 'productId', v_item.product_id, 'refundedQuantity', v_qty_to_refund)
            );
        END LOOP;
    ELSE
        FOR v_item IN
            SELECT oi.*, so.shop_id, so.status AS so_status
            FROM public.order_items oi
            JOIN public.seller_orders so ON so.id = oi.seller_order_id
            WHERE so.order_id = p_order_id
              AND (p_seller_order_id IS NULL OR so.id = p_seller_order_id)
              AND (oi.quantity - oi.refunded_quantity) > 0
            ORDER BY oi.product_id ASC NULLS LAST, oi.id ASC
            FOR UPDATE OF oi
        LOOP
            v_qty_to_refund := v_item.quantity - v_item.refunded_quantity;

            UPDATE public.order_items
            SET refunded_quantity = quantity,
                restocked_quantity = CASE
                    WHEN p_restock THEN quantity
                    ELSE restocked_quantity
                END
            WHERE id = v_item.id;

            v_total_refunded_items := v_total_refunded_items + v_qty_to_refund;

            IF p_restock AND v_item.product_id IS NOT NULL AND (v_item.quantity - v_item.restocked_quantity) > 0 THEN
                DECLARE
                    v_qty_to_restock INTEGER := v_item.quantity - v_item.restocked_quantity;
                BEGIN
                    SELECT p.* INTO v_product FROM public.products p WHERE p.id = v_item.product_id FOR UPDATE;
                    IF FOUND AND COALESCE(v_product.track_inventory, TRUE) = TRUE THEN
                        SELECT * INTO v_res
                        FROM public.inventory_reservations
                        WHERE order_id = p_order_id AND product_id = v_item.product_id
                        FOR UPDATE;

                        IF FOUND AND v_res.status = 'active' THEN
                            UPDATE public.inventory_reservations
                            SET status = 'released', released_at = v_now, release_reason = v_reason, updated_at = v_now
                            WHERE id = v_res.id;

                            UPDATE public.products
                            SET reserved_quantity = GREATEST(0, reserved_quantity - v_res.quantity),
                                updated_at = v_now
                            WHERE id = v_item.product_id;

                            PERFORM public._append_inventory_movement(
                                v_item.product_id, v_item.shop_id, 'release', v_reason,
                                0, -v_res.quantity,
                                v_product.quantity, v_product.quantity,
                                v_product.reserved_quantity, GREATEST(0, v_product.reserved_quantity - v_res.quantity),
                                'refund', COALESCE(p_refund_reference, p_order_id::TEXT),
                                p_actor_id, p_actor_role,
                                v_idem_key || ':item:' || v_item.id::TEXT,
                                v_reason
                            );
                        ELSE
                            UPDATE public.products
                            SET quantity = quantity + v_qty_to_restock,
                                updated_at = v_now
                            WHERE id = v_item.product_id;

                            PERFORM public._append_inventory_movement(
                                v_item.product_id, v_item.shop_id, v_movement_type, v_reason,
                                v_qty_to_restock, 0,
                                v_product.quantity, v_product.quantity + v_qty_to_restock,
                                v_product.reserved_quantity, v_product.reserved_quantity,
                                'refund', COALESCE(p_refund_reference, p_order_id::TEXT),
                                p_actor_id, p_actor_role,
                                v_idem_key || ':item:' || v_item.id::TEXT,
                                v_reason
                            );
                        END IF;

                        v_total_restocked_units := v_total_restocked_units + v_qty_to_restock;
                    END IF;
                END;
            END IF;

            v_items_processed := v_items_processed || jsonb_build_array(
                jsonb_build_object('orderItemId', v_item.id, 'productId', v_item.product_id, 'refundedQuantity', v_qty_to_refund)
            );
        END LOOP;
    END IF;

    -- Determine whether parent order is fully or partially refunded
    SELECT NOT EXISTS (
        SELECT 1
        FROM public.order_items oi
        JOIN public.seller_orders so ON so.id = oi.seller_order_id
        WHERE so.order_id = p_order_id
          AND oi.refunded_quantity < oi.quantity
    ) INTO v_all_items_refunded;

    v_new_payment_status := CASE
        WHEN v_all_items_refunded THEN 'refunded'
        WHEN v_total_refunded_items > 0 THEN 'partially_refunded'
        ELSE v_order.payment_status
    END;

    IF v_order.payment_status IN ('paid', 'partially_refunded') AND v_new_payment_status IS DISTINCT FROM v_order.payment_status THEN
        UPDATE public.orders
        SET payment_status = v_new_payment_status,
            updated_at = v_now
        WHERE id = p_order_id;

        IF v_payment.id IS NOT NULL THEN
            UPDATE public.payments
            SET status = v_new_payment_status,
                updated_at = v_now
            WHERE id = v_payment.id;

            IF COALESCE(p_refund_amount, 0) > 0 THEN
                INSERT INTO public.transactions (
                    payment_id, currency, gateway, gateway_transaction_id,
                    type, status, amount, idempotency_key, notes, processed_at, created_at, updated_at
                ) VALUES (
                    v_payment.id, v_payment.currency, v_payment.gateway, p_refund_reference,
                    'refund', 'succeeded', p_refund_amount, v_idem_key || ':tx',
                    v_reason, v_now, v_now, v_now
                )
                ON CONFLICT DO NOTHING
                RETURNING id INTO v_tx_id;
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'orderId', p_order_id,
        'paymentStatus', COALESCE(v_new_payment_status, v_order.payment_status),
        'orderStatus', v_order.status,
        'refundedUnits', v_total_refunded_items,
        'restockedUnits', v_total_restocked_units,
        'transactionId', v_tx_id,
        'items', v_items_processed
    );
END;
$$;


-- ============================================================================
-- 12. NEW RPC: reconcile_inventory_atomic (AUDIT & OPTIONAL REPAIR)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reconcile_inventory_atomic(
    p_product_id UUID DEFAULT NULL,
    p_auto_repair BOOLEAN DEFAULT FALSE,
    p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_row RECORD;
    v_product RECORD;
    v_discrepancies JSONB := '[]'::JSONB;
    v_total_checked INTEGER := 0;
    v_drift_count INTEGER := 0;
    v_repaired_count INTEGER := 0;
    v_reserved_drift INTEGER;
    v_quantity_drift INTEGER;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SET LOCAL lock_timeout = '10s';

    FOR v_row IN
        SELECT
            p.id AS product_id,
            p.name AS product_name,
            p.shop_id,
            p.quantity AS current_quantity,
            p.reserved_quantity AS current_reserved,
            p.available_quantity AS current_available,
            COALESCE((
                SELECT SUM(ir.quantity)::INTEGER
                FROM public.inventory_reservations ir
                WHERE ir.product_id = p.id AND ir.status = 'active'
            ), 0) AS expected_reserved,
            COALESCE((
                SELECT SUM(im.quantity_delta)::INTEGER
                FROM public.inventory_movements im
                WHERE im.product_id = p.id
            ), p.quantity) AS ledger_quantity
        FROM public.products p
        WHERE p.is_deleted = FALSE
          AND (p_product_id IS NULL OR p.id = p_product_id)
        ORDER BY p.id ASC
    LOOP
        v_total_checked := v_total_checked + 1;
        v_reserved_drift := v_row.current_reserved - v_row.expected_reserved;
        v_quantity_drift := v_row.current_quantity - v_row.ledger_quantity;

        IF v_reserved_drift <> 0 OR v_quantity_drift <> 0 THEN
            v_drift_count := v_drift_count + 1;

            IF p_auto_repair THEN
                SELECT * INTO v_product
                FROM public.products
                WHERE id = v_row.product_id
                FOR UPDATE;

                IF v_reserved_drift <> 0 AND v_row.expected_reserved <= v_product.quantity THEN
                    UPDATE public.products
                    SET reserved_quantity = v_row.expected_reserved,
                        updated_at = v_now
                    WHERE id = v_row.product_id;

                    PERFORM public._append_inventory_movement(
                        v_row.product_id,
                        v_row.shop_id,
                        'reconciliation_fix',
                        'reserved_quantity_reconciled',
                        0,
                        v_row.expected_reserved - v_product.reserved_quantity,
                        v_product.quantity,
                        v_product.quantity,
                        v_product.reserved_quantity,
                        v_row.expected_reserved,
                        'reconciliation',
                        v_now::TEXT,
                        p_actor_id,
                        'admin',
                        'reconcile:res:' || v_row.product_id::TEXT || ':' || EXTRACT(EPOCH FROM v_now)::TEXT,
                        'Auto-repaired reserved_quantity from active inventory_reservations sum'
                    );
                END IF;

                IF v_quantity_drift <> 0 THEN
                    SELECT * INTO v_product FROM public.products WHERE id = v_row.product_id;
                    PERFORM public._append_inventory_movement(
                        v_row.product_id,
                        v_row.shop_id,
                        'reconciliation_fix',
                        'ledger_baseline_reconciled',
                        v_quantity_drift,
                        0,
                        v_row.ledger_quantity,
                        v_product.quantity,
                        v_product.reserved_quantity,
                        v_product.reserved_quantity,
                        'reconciliation',
                        v_now::TEXT,
                        p_actor_id,
                        'admin',
                        'reconcile:qty:' || v_row.product_id::TEXT || ':' || EXTRACT(EPOCH FROM v_now)::TEXT,
                        'Recorded reconciliation_fix ledger entry to align ledger sum with DB quantity'
                    );
                END IF;

                v_repaired_count := v_repaired_count + 1;
            END IF;

            v_discrepancies := v_discrepancies || jsonb_build_array(
                jsonb_build_object(
                    'productId', v_row.product_id,
                    'productName', v_row.product_name,
                    'currentQuantity', v_row.current_quantity,
                    'ledgerQuantity', v_row.ledger_quantity,
                    'quantityDrift', v_quantity_drift,
                    'currentReserved', v_row.current_reserved,
                    'expectedReserved', v_row.expected_reserved,
                    'reservedDrift', v_reserved_drift,
                    'repaired', p_auto_repair
                )
            );
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', TRUE,
        'checkedProducts', v_total_checked,
        'driftCount', v_drift_count,
        'repairedCount', v_repaired_count,
        'autoRepair', p_auto_repair,
        'discrepancies', v_discrepancies
    );
END;
$$;


-- ============================================================================
-- 13. ZERO-TRUST FUNCTION EXECUTE GRANTS
-- ============================================================================
REVOKE ALL ON FUNCTION public._append_inventory_movement(UUID, UUID, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._append_inventory_movement(UUID, UUID, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public.record_timeout_refund_atomic(UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_timeout_refund_atomic(UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.adjust_inventory_atomic(UUID, TEXT, INTEGER, TEXT, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_atomic(UUID, TEXT, INTEGER, TEXT, UUID, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.bulk_adjust_inventory_atomic(JSONB, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_adjust_inventory_atomic(JSONB, UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.expire_inventory_reservations_atomic(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_inventory_reservations_atomic(INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.restock_order_refund_atomic(UUID, UUID, JSONB, BOOLEAN, TEXT, BIGINT, TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restock_order_refund_atomic(UUID, UUID, JSONB, BOOLEAN, TEXT, BIGINT, TEXT, UUID, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.reconcile_inventory_atomic(UUID, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_inventory_atomic(UUID, BOOLEAN, UUID) TO service_role;
