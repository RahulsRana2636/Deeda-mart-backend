-- ============================================================================
-- DEEDA-MART: PAYMENT METHOD PERSISTENCE, FAILED ORDER INTEGRITY & GATING
-- Migration: 008_payment_method_and_failed_order_integrity.sql
--
-- Changes:
--   1. Adds payment_method column + CHECK constraint + index to public.orders.
--   2. Backfills payment_method from public.payments for existing online orders
--      (and 'cod' for legacy unpaid placed/fulfilled orders without payment rows).
--   3. Expands orders_status_check and seller_orders_status_check to allow
--      'payment_failed'.
--   4. Redefines create_order_atomic with p_payment_method DEFAULT 'cod':
--        - Only 'cod' starts as orders.status = 'placed', seller_orders.status = 'placed'.
--        - Online methods start as orders.status = 'pending_payment', seller_orders.status = 'pending'.
--   5. Redefines fail_payment_attempt_atomic to mark non-stale failed attempts as:
--        - payments.status = 'failed'
--        - orders.payment_status = 'failed', orders.status = 'payment_failed'
--        - seller_orders.status = 'payment_failed'
--      and restores reserved inventory deterministically.
--   6. Redefines confirm_payment_atomic to recover pending_payment/payment_failed -> placed
--      (re-reserving stock if previously restored on failure) and sync payment_method.
--   7. Redefines cancel_order_atomic to avoid double-restoring stock for payment_failed
--      and include paymentMethod in JSONB DTO.
--   8. Redefines update_seller_order_status_atomic to block shopkeeper transitions on
--      payment_failed or unpaid non-COD orders and include paymentMethod in JSONB DTO.
-- ============================================================================

-- 1. ADD payment_method COLUMN TO public.orders
ALTER TABLE public.orders
ADD COLUMN IF NOT EXISTS payment_method TEXT
CHECK (
    payment_method IS NULL OR
    payment_method IN (
        'cod',
        'upi',
        'card',
        'netbanking',
        'wallet',
        'emi'
    )
);

CREATE INDEX IF NOT EXISTS idx_orders_payment_method ON public.orders(payment_method);

-- Backfill payment_method from existing payment records where available
UPDATE public.orders o
SET payment_method = p.payment_method
FROM public.payments p
WHERE p.order_id = o.id
  AND o.payment_method IS NULL
  AND p.payment_method IS NOT NULL;

-- Backfill clearly COD historical orders (unpaid active/completed orders with no gateway payment row)
UPDATE public.orders o
SET payment_method = 'cod'
WHERE o.payment_method IS NULL
  AND o.payment_status = 'unpaid'
  AND o.status IN ('placed', 'processing', 'partially_shipped', 'shipped', 'partially_delivered', 'delivered')
  AND NOT EXISTS (
      SELECT 1 FROM public.payments p WHERE p.order_id = o.id
  );

-- 2. EXPAND STATUS CONSTRAINTS TO INCLUDE 'payment_failed'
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
          AND pg_get_constraintdef(oid) NOT LIKE '%payment_method%'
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

ALTER TABLE public.orders ADD CONSTRAINT orders_status_check
    CHECK (status IN (
        'pending_payment',
        'payment_failed',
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
        'payment_failed',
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


-- 3. DROP OLD 5-ARG create_order_atomic OVERLOAD & CREATE 6-ARG WITH p_payment_method
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_order_atomic(
    p_user_id UUID,
    p_shipping_address_id UUID,
    p_idempotency_key TEXT,
    p_idempotency_hash TEXT,
    p_notes TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT 'cod'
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
    v_address RECORD;
    v_address_snapshot JSONB;
    v_customer_name TEXT;
    v_customer_phone TEXT;

    v_payment_method TEXT;
    v_initial_order_status TEXT;
    v_initial_seller_status TEXT;
    v_order_history_reason TEXT;
    v_seller_history_reason TEXT;

    v_subtotal BIGINT := 0;
    v_discount_total BIGINT := 0;
    v_shipping_total BIGINT := 50; -- Standard 50 INR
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

    v_final_order JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_payment_method := LOWER(TRIM(COALESCE(NULLIF(p_payment_method, ''), 'cod')));
    IF v_payment_method NOT IN ('cod', 'upi', 'card', 'netbanking', 'wallet', 'emi') THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Unsupported payment method %.', v_payment_method;
    END IF;

    -- Only COD places an active order without upfront gateway capture.
    IF v_payment_method = 'cod' THEN
        v_initial_order_status := 'placed';
        v_initial_seller_status := 'placed';
        v_order_history_reason := 'Cash on Delivery order placed by customer';
        v_seller_history_reason := 'Cash on Delivery seller order placed upon checkout';
    ELSE
        v_initial_order_status := 'pending_payment';
        v_initial_seller_status := 'pending';
        v_order_history_reason := 'Checkout initiated; awaiting online payment confirmation';
        v_seller_history_reason := 'Seller order initialized awaiting online payment';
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
    SELECT a.*
    INTO v_address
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
        SELECT p.*
        INTO v_product
        FROM public.products p
        WHERE p.id = v_cart_item.product_id
        FOR UPDATE;

        IF v_product.id IS NULL OR v_product.is_deleted = TRUE THEN
            RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % does not exist or has been removed.', v_cart_item.product_id;
        END IF;

        IF v_product.shop_id IS NULL THEN
            RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: Product % is not assigned to any shop.', v_product.name;
        END IF;

        IF v_product.availability <> 'In Stock' OR v_product.quantity IS NULL OR v_product.quantity < v_cart_item.quantity THEN
            RAISE EXCEPTION 'INSUFFICIENT_STOCK: Product % has insufficient stock. Available: %, Requested: %',
                v_product.name, COALESCE(v_product.quantity, 0), v_cart_item.quantity;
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
        order_number,
        user_id,
        status,
        payment_status,
        payment_method,
        currency,
        subtotal,
        discount_total,
        shipping_total,
        tax_total,
        grand_total,
        shipping_address_id,
        shipping_address_snapshot,
        customer_name,
        customer_phone,
        notes,
        idempotency_key,
        idempotency_hash
    ) VALUES (
        v_order_number,
        p_user_id,
        v_initial_order_status,
        'unpaid',
        v_payment_method,
        'INR',
        v_subtotal,
        v_discount_total,
        v_shipping_total,
        v_tax_total,
        v_grand_total,
        v_address.id,
        v_address_snapshot,
        v_customer_name,
        v_customer_phone,
        p_notes,
        p_idempotency_key,
        p_idempotency_hash
    ) RETURNING id INTO v_order_id;

    -- 6. Insert Order Status History for Parent Order
    INSERT INTO public.order_status_history (
        order_id,
        previous_status,
        new_status,
        changed_by,
        reason
    ) VALUES (
        v_order_id,
        NULL,
        v_initial_order_status,
        p_user_id,
        v_order_history_reason
    );

    -- 7. Group items by distinct shop (ordered deterministically) and assign collision-free sequential numbers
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

        -- Collision-free sequential sub-order numbering (-S01, -S02, ..., -S10, ..., -S100)
        v_seller_counter := v_seller_counter + 1;
        v_seller_order_number := v_order_number || '-S' || CASE
            WHEN v_seller_counter < 10 THEN '0' || v_seller_counter::TEXT
            ELSE v_seller_counter::TEXT
        END;

        INSERT INTO public.seller_orders (
            seller_order_number,
            order_id,
            shop_id,
            seller_id,
            shop_name_snapshot,
            status,
            currency,
            subtotal,
            discount_total,
            shipping_total,
            tax_total,
            total_amount
        ) VALUES (
            v_seller_order_number,
            v_order_id,
            v_seller_shop.shop_id,
            v_seller_shop.seller_id,
            v_seller_shop.shop_name,
            v_initial_seller_status,
            'INR',
            v_seller_subtotal,
            v_seller_discount,
            v_seller_shipping,
            0,
            v_seller_total
        ) RETURNING id INTO v_seller_order_id;

        INSERT INTO public.order_status_history (
            seller_order_id,
            previous_status,
            new_status,
            changed_by,
            reason
        ) VALUES (
            v_seller_order_id,
            NULL,
            v_initial_seller_status,
            p_user_id,
            v_seller_history_reason
        );

        FOR v_cart_item IN
            SELECT ci.product_id, ci.quantity, p.name, p.image_url, p.price, p.discount_price, p.color, p.size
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
                seller_order_id,
                product_id,
                product_name,
                product_image_url,
                selected_variant,
                unit_price,
                quantity,
                discount_amount,
                tax_amount,
                line_total,
                currency
            ) VALUES (
                v_seller_order_id,
                v_cart_item.product_id,
                v_cart_item.name,
                v_cart_item.image_url,
                jsonb_build_object('color', v_cart_item.color, 'size', v_cart_item.size),
                v_item_unit_price,
                v_cart_item.quantity,
                v_item_discount,
                0,
                v_item_line_total,
                'INR'
            );

            UPDATE public.products
            SET quantity = quantity - v_cart_item.quantity,
                availability = CASE WHEN (quantity - v_cart_item.quantity) <= 0 THEN 'Out of Stock' ELSE 'In Stock' END,
                updated_at = NOW()
            WHERE id = v_cart_item.product_id;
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


-- 4. REDEFINE confirm_payment_atomic TO SYNC payment_method AND RECOVER pending_payment/payment_failed -> placed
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
    v_item RECORD;
    v_product RECORD;
    v_failed_so_ids UUID[] := ARRAY[]::UUID[];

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

    -- 1. Snapshot hierarchy read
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

    -- 7. Determine Status Advancement and Recovery Policy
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

    -- If recovering from payment_failed where stock was previously released, re-reserve stock deterministically
    IF v_should_advance_status AND v_order.status = 'payment_failed' THEN
        SELECT array_agg(so.id ORDER BY so.id ASC)
        INTO v_failed_so_ids
        FROM public.seller_orders so
        WHERE so.order_id = v_order.id
          AND so.status = 'payment_failed';

        IF v_failed_so_ids IS NOT NULL AND array_length(v_failed_so_ids, 1) > 0 THEN
            FOR v_item IN
                SELECT oi.product_id, SUM(oi.quantity) AS total_qty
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

                IF v_product.availability <> 'In Stock' OR COALESCE(v_product.quantity, 0) < v_item.total_qty THEN
                    RAISE EXCEPTION 'INSUFFICIENT_STOCK: Insufficient stock for % upon late payment capture.', v_product.name;
                END IF;

                UPDATE public.products
                SET quantity = quantity - v_item.total_qty,
                    availability = CASE WHEN (quantity - v_item.total_qty) <= 0 THEN 'Out of Stock' ELSE 'In Stock' END,
                    updated_at = v_now
                WHERE id = v_item.product_id;
            END LOOP;
        END IF;
    END IF;

    -- 8. Update payment_attempts record
    UPDATE public.payment_attempts
    SET status = 'succeeded',
        gateway_payment_id = p_gateway_payment_id,
        payment_method = COALESCE(v_detected_method, payment_method),
        gateway_response = COALESCE(p_gateway_response, gateway_response),
        completed_at = v_now,
        updated_at = v_now
    WHERE id = v_attempt.id;

    -- 9. Update payments record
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
            payment_method = COALESCE(v_detected_method, payment_method),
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
            order_id,
            previous_status,
            new_status,
            changed_by,
            reason,
            created_at
        ) VALUES (
            v_order.id,
            v_order.status,
            'placed',
            v_user_id,
            v_order_history_reason,
            v_now
        );
    ELSE
        IF v_order.payment_status <> 'paid' OR (v_detected_method IS NOT NULL AND v_order.payment_method IS DISTINCT FROM v_detected_method) THEN
            UPDATE public.orders
            SET payment_status = 'paid',
                payment_method = COALESCE(v_detected_method, payment_method),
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
        'message', 'Payment verified and placed successfully'
    );

    RETURN v_result;
END;
$$;


-- 5. REDEFINE fail_payment_attempt_atomic TO TRANSITION ORDER & SUB-ORDERS TO 'payment_failed' AND RESTORE STOCK
CREATE OR REPLACE FUNCTION public.fail_payment_attempt_atomic(
    p_payment_attempt_id UUID,
    p_failure_code TEXT,
    p_failure_message TEXT,
    p_gateway_payment_id TEXT DEFAULT NULL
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
    v_item RECORD;
    v_transitioned_so_ids UUID[] := ARRAY[]::UUID[];

    v_now TIMESTAMPTZ := NOW();
    v_is_stale_attempt BOOLEAN := FALSE;
    v_updated_parent_status BOOLEAN := FALSE;
    v_new_order_status TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    -- 1. Snapshot read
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

    -- 3. Lock payments SECOND
    SELECT * INTO v_payment
    FROM public.payments
    WHERE id = v_pa_payment_id
    FOR UPDATE;

    -- 4. Lock payment_attempts THIRD
    SELECT * INTO v_attempt
    FROM public.payment_attempts
    WHERE id = p_payment_attempt_id
    FOR UPDATE;

    -- Idempotent replay check
    IF v_attempt.status IN ('succeeded', 'failed') THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'paymentAttemptId', v_attempt.id,
            'attemptStatus', v_attempt.status,
            'paymentStatus', v_payment.status,
            'orderPaymentStatus', v_order.payment_status,
            'orderStatus', v_order.status,
            'isStaleAttempt', (v_attempt.attempt_number < v_payment.attempt_number)
        );
    END IF;

    -- 5. Mark attempt failed
    UPDATE public.payment_attempts
    SET status = 'failed',
        failure_code = p_failure_code,
        failure_message = p_failure_message,
        gateway_payment_id = COALESCE(p_gateway_payment_id, gateway_payment_id),
        completed_at = v_now,
        updated_at = v_now
    WHERE id = v_attempt.id;

    v_new_order_status := v_order.status;

    -- 6. Stale-attempt & Paid Guard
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
            order_id,
            previous_status,
            new_status,
            changed_by,
            reason,
            created_at
        ) VALUES (
            v_order.id,
            v_order.status,
            v_new_order_status,
            v_user_id,
            COALESCE(p_failure_message, 'Payment failed'),
            v_now
        );

        -- Transition child seller orders from pending -> payment_failed & restore reserved stock deterministically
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
                    seller_order_id,
                    previous_status,
                    new_status,
                    changed_by,
                    reason,
                    created_at
                ) VALUES (
                    v_so.id,
                    v_so.status,
                    'payment_failed',
                    v_user_id,
                    COALESCE(p_failure_message, 'Payment failed'),
                    v_now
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
                        updated_at = v_now
                    WHERE p.id = v_item.product_id;
                END LOOP;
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
        'isStaleAttempt', v_is_stale_attempt
    );
END;
$$;


-- 6. REDEFINE cancel_order_atomic (prevent double restock on payment_failed, expose paymentMethod)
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
    v_restock_so_ids UUID[] := ARRAY[]::UUID[];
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
          AND status IN ('pending', 'payment_failed', 'placed', 'accepted', 'processing', 'packed', 'ready_for_pickup')
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        UPDATE public.seller_orders
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE id = v_so.id;

        -- Only restore inventory if sub-order still held reserved stock (payment_failed already restored stock)
        IF v_so.status <> 'payment_failed' THEN
            v_restock_so_ids := array_append(v_restock_so_ids, v_so.id);
        END IF;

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

    IF array_length(v_restock_so_ids, 1) > 0 THEN
        FOR v_item IN
            SELECT oi.product_id, SUM(oi.quantity) AS total_qty
            FROM public.order_items oi
            WHERE oi.seller_order_id = ANY(v_restock_so_ids)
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


-- 7. REDEFINE update_seller_order_status_atomic TO GATE UNPAID ONLINE ORDERS & EXPOSE paymentMethod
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

    -- Gate non-COD unpaid or failed online orders from seller fulfillment workflow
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


-- 8. GRANTS & SECURITY HARDENING
REVOKE ALL ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_atomic(UUID, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_seller_order_status_atomic(UUID, TEXT, UUID, TEXT, TEXT) TO service_role;
