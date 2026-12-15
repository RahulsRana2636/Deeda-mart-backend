-- ============================================================================
-- DEEDA-MART: PHASE 8 - ATOMIC POST-PURCHASE LIFECYCLE RPCS
-- Migration: 002_returns_refunds_disputes_rpcs.sql
--
-- Features:
--   1. Seller balance & commission ledger accounting RPCs
--   2. Package-level pre-shipment cancellation (cancel_seller_order_atomic)
--   3. Return request creation, seller review, admin override, inspection & replacement
--   4. Two-phase DB-locked refund reservation, finalization, and exception handling
--   5. Dispute creation, messaging, and admin resolution/override RPCs
--   6. Strict service_role-only EXECUTE grants
-- ============================================================================

-- ============================================================================
-- 1. INTERNAL HELPER: ENSURE & RECORD SELLER SALE CREDIT + COMMISSION DEBIT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_seller_order_sale_atomic(
    p_seller_order_id UUID,
    p_mark_available BOOLEAN DEFAULT FALSE,
    p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_so RECORD;
    v_order RECORD;
    v_shop RECORD;
    v_comm_bps INTEGER;
    v_comm_amt NUMERIC(14,2);
    v_net_amt NUMERIC(14,2);
    v_bal RECORD;
    v_new_total_bal NUMERIC(14,2);
    v_credit_key TEXT;
    v_release_key TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_so
    FROM public.seller_orders
    WHERE id = p_seller_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller order % not found.', p_seller_order_id;
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = v_so.order_id;
    SELECT * INTO v_shop FROM public.shops WHERE id = v_so.shop_id;

    INSERT INTO public.seller_balances (shop_id, seller_id, currency)
    VALUES (v_so.shop_id, v_so.seller_id, COALESCE(v_so.currency, 'INR'))
    ON CONFLICT (shop_id) DO NOTHING;

    SELECT * INTO v_bal
    FROM public.seller_balances
    WHERE shop_id = v_so.shop_id
    FOR UPDATE;

    v_credit_key := 'sale:order_credit:' || v_so.id::TEXT;
    v_release_key := 'sale:release_available:' || v_so.id::TEXT;

    IF NOT EXISTS (SELECT 1 FROM public.seller_ledger_entries WHERE idempotency_key = v_credit_key) THEN
        v_comm_bps := COALESCE(v_so.commission_rate_bps, v_shop.commission_rate_bps, 1000);
        v_comm_amt := ROUND((v_so.total_amount::NUMERIC * v_comm_bps) / 10000.0, 2);
        v_net_amt := ROUND(v_so.total_amount::NUMERIC - v_comm_amt, 2);

        UPDATE public.seller_orders
        SET commission_rate_bps = v_comm_bps,
            commission_amount = v_comm_amt,
            net_seller_amount = v_net_amt
        WHERE id = v_so.id;

        UPDATE public.seller_balances
        SET available_balance = CASE WHEN p_mark_available OR v_so.status = 'delivered' THEN available_balance + v_net_amt ELSE available_balance END,
            pending_balance = CASE WHEN NOT (p_mark_available OR v_so.status = 'delivered') THEN pending_balance + v_net_amt ELSE pending_balance END,
            total_gross_sales = total_gross_sales + v_so.total_amount::NUMERIC,
            total_commission_charged = total_commission_charged + v_comm_amt,
            updated_at = NOW()
        WHERE shop_id = v_so.shop_id
        RETURNING (available_balance + pending_balance) INTO v_new_total_bal;

        INSERT INTO public.seller_ledger_entries (
            shop_id, seller_id, order_id, seller_order_id, entry_type,
            gross_amount, commission_amount, net_amount, balance_after,
            currency, idempotency_key, notes, created_by
        ) VALUES (
            v_so.shop_id, v_so.seller_id, v_so.order_id, v_so.id, 'order_credit',
            v_so.total_amount::NUMERIC, v_comm_amt, v_net_amt, v_new_total_bal,
            COALESCE(v_so.currency, 'INR'), v_credit_key,
            'Seller order sale credit (commission ' || v_comm_bps || ' bps)', p_actor_id
        );

        IF p_mark_available OR v_so.status = 'delivered' THEN
            INSERT INTO public.seller_ledger_entries (
                shop_id, seller_id, order_id, seller_order_id, entry_type,
                gross_amount, commission_amount, net_amount, balance_after,
                currency, idempotency_key, notes, created_by
            ) VALUES (
                v_so.shop_id, v_so.seller_id, v_so.order_id, v_so.id, 'commission_debit',
                0, v_comm_amt, -v_comm_amt, v_new_total_bal,
                COALESCE(v_so.currency, 'INR'), v_release_key,
                'Order delivered and settled to available balance', p_actor_id
            )
            ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;
    ELSIF p_mark_available AND NOT EXISTS (SELECT 1 FROM public.seller_ledger_entries WHERE idempotency_key = v_release_key) THEN
        v_net_amt := COALESCE(v_so.net_seller_amount, 0);
        IF v_bal.pending_balance >= v_net_amt AND v_net_amt > 0 THEN
            UPDATE public.seller_balances
            SET pending_balance = pending_balance - v_net_amt,
                available_balance = available_balance + v_net_amt,
                updated_at = NOW()
            WHERE shop_id = v_so.shop_id
            RETURNING (available_balance + pending_balance) INTO v_new_total_bal;

            INSERT INTO public.seller_ledger_entries (
                shop_id, seller_id, order_id, seller_order_id, entry_type,
                gross_amount, commission_amount, net_amount, balance_after,
                currency, idempotency_key, notes, created_by
            ) VALUES (
                v_so.shop_id, v_so.seller_id, v_so.order_id, v_so.id, 'dispute_release',
                0, 0, 0, v_new_total_bal,
                COALESCE(v_so.currency, 'INR'), v_release_key,
                'Pending balance released to available upon delivery', p_actor_id
            )
            ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;
    END IF;

    SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = v_so.shop_id;
    RETURN jsonb_build_object(
        'success', TRUE,
        'shopId', v_so.shop_id,
        'availableBalance', v_bal.available_balance,
        'pendingBalance', v_bal.pending_balance
    );
END;
$$;

-- ============================================================================
-- 2. PACKAGE-LEVEL PRE-SHIPMENT CANCELLATION (cancel_seller_order_atomic)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cancel_seller_order_atomic(
    p_order_id UUID,
    p_seller_order_id UUID,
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
    v_shp RECORD;
    v_item RECORD;
    v_res RECORD;
    v_product RECORD;
    v_reason TEXT;
    v_now TIMESTAMPTZ := NOW();
    v_total_so INTEGER;
    v_cancelled_so INTEGER;
    v_new_parent_status TEXT;
    v_result JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';
    v_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'Package cancelled prior to shipment');

    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    SELECT * INTO v_so
    FROM public.seller_orders
    WHERE id = p_seller_order_id AND order_id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Package % not found in order %.', p_seller_order_id, p_order_id;
    END IF;

    IF p_user_role <> 'admin'
       AND NOT (p_user_role = 'shopkeeper' AND v_so.seller_id = p_user_id)
       AND v_order.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to cancel this package.';
    END IF;

    IF v_so.status = 'cancelled' THEN
        RAISE EXCEPTION 'ORDER_ALREADY_CANCELLED: This package is already cancelled.';
    END IF;

    IF v_so.status NOT IN ('pending', 'placed', 'accepted', 'processing', 'packed', 'ready_for_pickup') THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_SHIPPED: Package in status % cannot be cancelled directly.', v_so.status;
    END IF;

    -- Block if any shipment is already picked up or further along
    IF EXISTS (
        SELECT 1 FROM public.shipments
        WHERE seller_order_id = p_seller_order_id
          AND status NOT IN ('label_created', 'pickup_scheduled', 'cancelled')
    ) THEN
        RAISE EXCEPTION 'CANNOT_CANCEL_IN_TRANSIT: Package shipment has already been handed over to courier.';
    END IF;

    -- Cancel any pre-pickup shipments
    FOR v_shp IN
        SELECT * FROM public.shipments
        WHERE seller_order_id = p_seller_order_id
          AND status IN ('label_created', 'pickup_scheduled')
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        UPDATE public.shipments
        SET status = 'cancelled', updated_at = v_now
        WHERE id = v_shp.id;

        INSERT INTO public.shipment_events (
            shipment_id, previous_status, new_status, event_code, description, actor_id, actor_type, occurred_at
        ) VALUES (
            v_shp.id, v_shp.status, 'cancelled', 'CANCELLED', v_reason, p_user_id,
            CASE WHEN p_user_role IN ('admin', 'shopkeeper') THEN 'seller' ELSE 'system' END, v_now
        );
    END LOOP;

    UPDATE public.seller_orders
    SET status = 'cancelled',
        cancelled_at = v_now,
        updated_at = v_now
    WHERE id = p_seller_order_id;

    INSERT INTO public.order_status_history (
        seller_order_id, previous_status, new_status, changed_by, reason
    ) VALUES (
        p_seller_order_id, v_so.status, 'cancelled', p_user_id, v_reason
    );

    -- Restore/release inventory for items in this seller order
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
        FOR UPDATE OF oi
    LOOP
        SELECT p.* INTO v_product FROM public.products p WHERE p.id = v_item.product_id FOR UPDATE;
        IF v_product.id IS NULL OR COALESCE(v_product.track_inventory, TRUE) = FALSE THEN
            CONTINUE;
        END IF;

        SELECT * INTO v_res
        FROM public.inventory_reservations
        WHERE order_id = p_order_id AND product_id = v_item.product_id
        FOR UPDATE;

        IF FOUND AND v_res.status = 'active' THEN
            UPDATE public.inventory_reservations
            SET status = 'released', released_at = v_now, release_reason = v_reason, updated_at = v_now
            WHERE id = v_res.id;

            UPDATE public.products
            SET reserved_quantity = GREATEST(0, reserved_quantity - LEAST(v_item.qty_to_restore, v_res.quantity)),
                updated_at = v_now
            WHERE id = v_item.product_id;

            UPDATE public.order_items SET restocked_quantity = quantity WHERE id = v_item.order_item_id;

            PERFORM public._append_inventory_movement(
                v_item.product_id, v_so.shop_id, 'release', 'package_cancelled',
                0, -LEAST(v_item.qty_to_restore, v_res.quantity),
                v_product.quantity, v_product.quantity,
                v_product.reserved_quantity, GREATEST(0, v_product.reserved_quantity - LEAST(v_item.qty_to_restore, v_res.quantity)),
                'seller_order', p_seller_order_id::TEXT,
                p_user_id, p_user_role,
                'cancel_pkg:' || p_seller_order_id::TEXT || ':release:' || v_item.order_item_id::TEXT,
                v_reason
            );
        ELSE
            UPDATE public.products
            SET quantity = quantity + v_item.qty_to_restore,
                updated_at = v_now
            WHERE id = v_item.product_id;

            UPDATE public.order_items SET restocked_quantity = quantity WHERE id = v_item.order_item_id;

            PERFORM public._append_inventory_movement(
                v_item.product_id, v_so.shop_id, 'cancel_restock', 'package_cancelled',
                v_item.qty_to_restore, 0,
                v_product.quantity, v_product.quantity + v_item.qty_to_restore,
                v_product.reserved_quantity, v_product.reserved_quantity,
                'seller_order', p_seller_order_id::TEXT,
                p_user_id, p_user_role,
                'cancel_pkg:' || p_seller_order_id::TEXT || ':restock:' || v_item.order_item_id::TEXT,
                v_reason
            );
        END IF;
    END LOOP;

    SELECT COUNT(*), COUNT(*) FILTER (WHERE status IN ('cancelled', 'rejected'))
    INTO v_total_so, v_cancelled_so
    FROM public.seller_orders
    WHERE order_id = p_order_id;

    v_new_parent_status := CASE
        WHEN v_cancelled_so = v_total_so THEN 'cancelled'
        ELSE 'partially_cancelled'
    END;

    IF v_new_parent_status IS DISTINCT FROM v_order.status THEN
        UPDATE public.orders
        SET status = v_new_parent_status, updated_at = v_now
        WHERE id = p_order_id;

        INSERT INTO public.order_status_history (
            order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            p_order_id, v_order.status, v_new_parent_status, p_user_id, v_reason
        );
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'orderId', p_order_id,
        'sellerOrderId', p_seller_order_id,
        'sellerOrderStatus', 'cancelled',
        'parentOrderStatus', v_new_parent_status,
        'paymentStatus', v_order.payment_status,
        'cancelledAmount', v_so.total_amount,
        'isFullOrderCancelled', (v_new_parent_status = 'cancelled')
    );
END;
$$;

-- ============================================================================
-- 3. CREATE RETURN REQUEST ATOMIC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_return_request_atomic(
    p_order_id UUID,
    p_seller_order_id UUID,
    p_customer_id UUID,
    p_user_role TEXT,
    p_resolution_type TEXT,
    p_reason_code TEXT,
    p_reason_details TEXT DEFAULT NULL,
    p_items JSONB DEFAULT '[]'::JSONB,
    p_evidence JSONB DEFAULT '[]'::JSONB,
    p_payout_destination JSONB DEFAULT '{}'::JSONB,
    p_idempotency_key TEXT DEFAULT NULL,
    p_default_window_days INTEGER DEFAULT 7
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
    v_so RECORD;
    v_shop RECORD;
    v_existing RECORD;
    v_req_item RECORD;
    v_oi RECORD;
    v_product RECORD;
    v_ev RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_idem_key TEXT;
    v_return_id UUID;
    v_return_number TEXT;
    v_active_return_qty INTEGER;
    v_remaining_qty INTEGER;
    v_window_days INTEGER;
    v_delivered_ref TIMESTAMPTZ;
    v_line_refund NUMERIC(14,2);
    v_total_requested NUMERIC(14,2) := 0;
    v_restock_eligible BOOLEAN := FALSE;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_idem_key := COALESCE(NULLIF(TRIM(p_idempotency_key), ''), 'ret:' || p_order_id::TEXT || ':' || p_seller_order_id::TEXT || ':' || gen_random_uuid()::TEXT);

    SELECT * INTO v_existing
    FROM public.return_requests
    WHERE customer_id = p_customer_id AND idempotency_key = v_idem_key;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'returnId', v_existing.id,
            'returnNumber', v_existing.return_number,
            'status', v_existing.status
        );
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    IF p_user_role <> 'admin' AND v_order.user_id <> p_customer_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not own this order.';
    END IF;

    SELECT * INTO v_so
    FROM public.seller_orders
    WHERE id = p_seller_order_id AND order_id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller package % does not exist on order %.', p_seller_order_id, p_order_id;
    END IF;

    IF v_so.status <> 'delivered' THEN
        RAISE EXCEPTION 'RETURN_NOT_ELIGIBLE: Returns can only be requested for delivered packages (current status: %).', v_so.status;
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'RETURN_ITEMS_REQUIRED: At least one item must be selected for return.';
    END IF;

    SELECT * INTO v_shop FROM public.shops WHERE id = v_so.shop_id;
    v_delivered_ref := COALESCE(v_so.delivered_at, v_so.updated_at, v_so.created_at);

    v_return_number := 'RET-' || TO_CHAR(v_now, 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    INSERT INTO public.return_requests (
        return_number, order_id, seller_order_id, shop_id, seller_id, customer_id,
        resolution_type, reason_code, reason_details, status,
        restock_eligible, requested_refund_amount, currency, payout_destination, idempotency_key
    ) VALUES (
        v_return_number, p_order_id, p_seller_order_id, v_so.shop_id, v_so.seller_id, v_order.user_id,
        COALESCE(NULLIF(TRIM(p_resolution_type), ''), 'refund'),
        p_reason_code,
        NULLIF(TRIM(p_reason_details), ''),
        'requested',
        FALSE, 0, COALESCE(v_order.currency, 'INR'),
        COALESCE(p_payout_destination, '{}'::JSONB),
        v_idem_key
    ) RETURNING id INTO v_return_id;

    FOR v_req_item IN
        SELECT
            (elem->>'orderItemId')::UUID AS order_item_id,
            COALESCE((elem->>'quantity')::INTEGER, 0) AS req_qty,
            NULLIF(TRIM(elem->>'replacementProductId'), '')::UUID AS replacement_product_id,
            COALESCE(elem->'replacementVariant', '{}'::JSONB) AS replacement_variant
        FROM jsonb_array_elements(p_items) AS elem
        ORDER BY (elem->>'orderItemId')::UUID ASC
    LOOP
        SELECT oi.* INTO v_oi
        FROM public.order_items oi
        WHERE oi.id = v_req_item.order_item_id
          AND oi.seller_order_id = p_seller_order_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'ORDER_ITEM_NOT_FOUND: Item % does not belong to seller order %.', v_req_item.order_item_id, p_seller_order_id;
        END IF;

        IF v_oi.product_id IS NOT NULL THEN
            SELECT * INTO v_product FROM public.products WHERE id = v_oi.product_id;
            IF FOUND THEN
                IF COALESCE(v_product.is_returnable, TRUE) = FALSE AND p_user_role <> 'admin' THEN
                    RAISE EXCEPTION 'PRODUCT_NOT_RETURNABLE: "%" is marked as non-returnable.', v_oi.product_name;
                END IF;

                v_window_days := COALESCE(v_product.return_window_days, v_shop.default_return_window_days, p_default_window_days, 7);
                IF p_user_role <> 'admin' AND v_window_days > 0 AND v_now > (v_delivered_ref + (v_window_days || ' days')::INTERVAL) THEN
                    RAISE EXCEPTION 'RETURN_WINDOW_EXPIRED: The % day return window for "%" has expired.', v_window_days, v_oi.product_name;
                END IF;

                IF COALESCE(v_product.restock_on_return, TRUE) = TRUE THEN
                    v_restock_eligible := TRUE;
                END IF;
            END IF;
        END IF;

        SELECT COALESCE(SUM(ri.quantity), 0)::INTEGER INTO v_active_return_qty
        FROM public.return_items ri
        JOIN public.return_requests rr ON rr.id = ri.return_request_id
        WHERE ri.order_item_id = v_oi.id
          AND rr.id <> v_return_id
          AND rr.status NOT IN ('rejected', 'cancelled_by_customer');

        v_remaining_qty := v_oi.quantity - GREATEST(v_oi.refunded_quantity, v_active_return_qty);
        IF v_req_item.req_qty <= 0 OR v_req_item.req_qty > v_remaining_qty THEN
            RAISE EXCEPTION 'INVALID_RETURN_QUANTITY: Requested return quantity % exceeds returnable quantity % for "%".',
                v_req_item.req_qty, GREATEST(0, v_remaining_qty), v_oi.product_name;
        END IF;

        v_line_refund := ROUND((v_oi.line_total::NUMERIC / v_oi.quantity) * v_req_item.req_qty, 2);
        v_total_requested := v_total_requested + v_line_refund;

        INSERT INTO public.return_items (
            return_request_id, order_item_id, product_id, product_name,
            quantity, unit_price, refundable_line_amount, replacement_product_id, replacement_variant
        ) VALUES (
            v_return_id, v_oi.id, v_oi.product_id, v_oi.product_name,
            v_req_item.req_qty, v_oi.unit_price, v_line_refund,
            COALESCE(v_req_item.replacement_product_id, v_oi.product_id),
            COALESCE(v_req_item.replacement_variant, v_oi.selected_variant)
        );
    END LOOP;

    UPDATE public.return_requests
    SET requested_refund_amount = v_total_requested,
        restock_eligible = v_restock_eligible
    WHERE id = v_return_id;

    IF p_evidence IS NOT NULL AND jsonb_typeof(p_evidence) = 'array' THEN
        FOR v_ev IN
            SELECT
                elem->>'imageUrl' AS image_url,
                elem->>'publicId' AS public_id,
                elem->>'caption' AS caption
            FROM jsonb_array_elements(p_evidence) AS elem
        LOOP
            IF COALESCE(TRIM(v_ev.image_url), '') <> '' THEN
                INSERT INTO public.return_evidence (
                    return_request_id, uploaded_by, uploader_role, image_url, public_id, caption
                ) VALUES (
                    v_return_id, p_customer_id,
                    CASE WHEN p_user_role IN ('admin', 'shopkeeper') THEN p_user_role ELSE 'customer' END,
                    v_ev.image_url, v_ev.public_id, v_ev.caption
                );
            END IF;
        END LOOP;
    END IF;

    INSERT INTO public.return_events (
        return_request_id, previous_status, new_status, actor_id, actor_role, notes
    ) VALUES (
        v_return_id, NULL, 'requested', p_customer_id,
        CASE WHEN p_user_role IN ('admin', 'shopkeeper') THEN p_user_role ELSE 'customer' END,
        COALESCE(NULLIF(TRIM(p_reason_details), ''), 'Return requested (' || p_reason_code || ')')
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'returnId', v_return_id,
        'returnNumber', v_return_number,
        'orderId', p_order_id,
        'orderNumber', v_order.order_number,
        'sellerOrderId', p_seller_order_id,
        'shopName', v_so.shop_name_snapshot,
        'customerId', v_order.user_id,
        'sellerId', v_so.seller_id,
        'status', 'requested',
        'requestedRefundAmount', v_total_requested
    );
END;
$$;

-- ============================================================================
-- 4. REVIEW RETURN REQUEST ATOMIC (SHOPKEEPER APPROVE/REJECT & ADMIN OVERRIDE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.review_return_request_atomic(
    p_return_id UUID,
    p_actor_id UUID,
    p_actor_role TEXT,
    p_decision TEXT,
    p_rejection_reason TEXT DEFAULT NULL,
    p_seller_notes TEXT DEFAULT NULL,
    p_override_reason TEXT DEFAULT NULL,
    p_approved_refund_amount NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ret RECORD;
    v_order RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_new_status TEXT;
    v_notes TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_ret FROM public.return_requests WHERE id = p_return_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'RETURN_NOT_FOUND: Return request % does not exist.', p_return_id;
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = v_ret.order_id;

    IF p_actor_role <> 'admin' AND NOT (p_actor_role = 'shopkeeper' AND v_ret.seller_id = p_actor_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not have permission to review this return request.';
    END IF;

    IF p_decision = 'rejected' THEN
        IF NULLIF(TRIM(p_rejection_reason), '') IS NULL THEN
            RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: A rejection reason is mandatory when rejecting a return.';
        END IF;
        IF v_ret.status NOT IN ('requested', 'under_review') THEN
            RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Return in status % cannot be rejected.', v_ret.status;
        END IF;
        v_new_status := 'rejected';
        v_notes := TRIM(p_rejection_reason);
    ELSIF p_decision = 'approved' THEN
        IF v_ret.status NOT IN ('requested', 'under_review') THEN
            RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Return in status % cannot be approved.', v_ret.status;
        END IF;
        v_new_status := 'approved';
        v_notes := COALESCE(NULLIF(TRIM(p_seller_notes), ''), 'Return request approved');
    ELSIF p_decision = 'under_review' THEN
        IF v_ret.status <> 'requested' THEN
            RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Return in status % cannot move to under_review.', v_ret.status;
        END IF;
        v_new_status := 'under_review';
        v_notes := COALESCE(NULLIF(TRIM(p_seller_notes), ''), 'Return request marked under review');
    ELSIF p_decision = 'overridden_approved' THEN
        IF p_actor_role <> 'admin' THEN
            RAISE EXCEPTION 'FORBIDDEN: Only administrators can override return decisions.';
        END IF;
        IF NULLIF(TRIM(p_override_reason), '') IS NULL THEN
            RAISE EXCEPTION 'OVERRIDE_REASON_REQUIRED: Admin override reason is mandatory.';
        END IF;
        IF v_ret.status NOT IN ('rejected', 'disputed', 'requested', 'under_review') THEN
            RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Return in status % cannot be overridden.', v_ret.status;
        END IF;
        v_new_status := 'overridden_approved';
        v_notes := 'Admin override: ' || TRIM(p_override_reason);
    ELSE
        RAISE EXCEPTION 'INVALID_DECISION: Unsupported return review decision %.', p_decision;
    END IF;

    UPDATE public.return_requests
    SET status = v_new_status,
        rejection_reason = CASE WHEN v_new_status = 'rejected' THEN TRIM(p_rejection_reason) ELSE rejection_reason END,
        seller_notes = COALESCE(NULLIF(TRIM(p_seller_notes), ''), seller_notes),
        admin_override_reason = CASE WHEN v_new_status = 'overridden_approved' THEN TRIM(p_override_reason) ELSE admin_override_reason END,
        overridden_by = CASE WHEN v_new_status = 'overridden_approved' THEN p_actor_id ELSE overridden_by END,
        overridden_at = CASE WHEN v_new_status = 'overridden_approved' THEN v_now ELSE overridden_at END,
        approved_refund_amount = COALESCE(p_approved_refund_amount, approved_refund_amount, requested_refund_amount),
        reviewed_by = p_actor_id,
        reviewed_at = v_now,
        updated_at = v_now
    WHERE id = p_return_id;

    INSERT INTO public.return_events (
        return_request_id, previous_status, new_status, actor_id, actor_role, notes
    ) VALUES (
        p_return_id, v_ret.status, v_new_status, p_actor_id, p_actor_role, v_notes
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'returnId', v_ret.id,
        'returnNumber', v_ret.return_number,
        'orderId', v_ret.order_id,
        'orderNumber', v_order.order_number,
        'customerId', v_ret.customer_id,
        'sellerId', v_ret.seller_id,
        'previousStatus', v_ret.status,
        'status', v_new_status,
        'approvedRefundAmount', COALESCE(p_approved_refund_amount, v_ret.approved_refund_amount, v_ret.requested_refund_amount),
        'currency', v_ret.currency
    );
END;
$$;

-- ============================================================================
-- 5. RETURN LOGISTICS, INSPECTION & REPLACEMENT STOCK ALLOCATION ATOMIC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.process_return_step_atomic(
    p_return_id UUID,
    p_actor_id UUID,
    p_actor_role TEXT,
    p_action TEXT,
    p_reverse_courier_name TEXT DEFAULT NULL,
    p_reverse_tracking_number TEXT DEFAULT NULL,
    p_inspection_condition TEXT DEFAULT NULL,
    p_inspection_notes TEXT DEFAULT NULL,
    p_replacement_shipment_id UUID DEFAULT NULL,
    p_replacement_notes TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ret RECORD;
    v_ri RECORD;
    v_oi RECORD;
    v_product RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_new_status TEXT;
    v_restock_eligible BOOLEAN;
    v_should_restock BOOLEAN := FALSE;
    v_rep_product_id UUID;
    v_event_note TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_ret FROM public.return_requests WHERE id = p_return_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'RETURN_NOT_FOUND: Return request % does not exist.', p_return_id;
    END IF;

    IF p_action = 'cancel_by_customer' THEN
        IF p_actor_role <> 'admin' AND v_ret.customer_id <> p_actor_id THEN
            RAISE EXCEPTION 'FORBIDDEN: Only the customer can withdraw this return request.';
        END IF;
        IF v_ret.status NOT IN ('requested', 'under_review') THEN
            RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Return in status % can no longer be withdrawn.', v_ret.status;
        END IF;
        v_new_status := 'cancelled_by_customer';
        v_event_note := COALESCE(NULLIF(TRIM(p_notes), ''), 'Return withdrawn by customer');
    ELSE
        IF p_actor_role <> 'admin' AND NOT (p_actor_role = 'shopkeeper' AND v_ret.seller_id = p_actor_id) THEN
            RAISE EXCEPTION 'FORBIDDEN: Only the seller or admin can process this return step.';
        END IF;

        IF p_action = 'schedule_pickup' THEN
            IF v_ret.status NOT IN ('approved', 'overridden_approved') THEN
                RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Cannot schedule pickup from status %.', v_ret.status;
            END IF;
            v_new_status := 'pickup_scheduled';
            v_event_note := 'Reverse pickup scheduled' || COALESCE(' via ' || NULLIF(TRIM(p_reverse_courier_name), ''), '');
        ELSIF p_action = 'mark_in_transit' THEN
            IF v_ret.status NOT IN ('approved', 'overridden_approved', 'pickup_scheduled') THEN
                RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Cannot mark in_transit from status %.', v_ret.status;
            END IF;
            v_new_status := 'in_transit';
            v_event_note := COALESCE(NULLIF(TRIM(p_notes), ''), 'Return shipment picked up and in transit');
        ELSIF p_action = 'mark_received' THEN
            IF v_ret.status NOT IN ('approved', 'overridden_approved', 'pickup_scheduled', 'in_transit') THEN
                RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Cannot mark received from status %.', v_ret.status;
            END IF;
            v_new_status := 'received_by_seller';
            v_event_note := COALESCE(NULLIF(TRIM(p_notes), ''), 'Returned package received by seller');
        ELSIF p_action = 'inspect' THEN
            IF v_ret.status NOT IN ('approved', 'overridden_approved', 'pickup_scheduled', 'in_transit', 'received_by_seller') THEN
                RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Cannot inspect return from status %.', v_ret.status;
            END IF;
            IF NULLIF(TRIM(p_inspection_condition), '') IS NULL THEN
                RAISE EXCEPTION 'INSPECTION_CONDITION_REQUIRED: Inspection condition is required.';
            END IF;
            v_new_status := 'inspected';
            v_restock_eligible := FALSE;

            -- Evaluate policy per return item
            FOR v_ri IN
                SELECT ri.*, COALESCE(p.restock_on_return, TRUE) AS prod_restockable
                FROM public.return_items ri
                LEFT JOIN public.products p ON p.id = ri.product_id
                WHERE ri.return_request_id = p_return_id
                ORDER BY ri.id ASC
            LOOP
                IF v_ri.prod_restockable AND p_inspection_condition IN ('resellable', 'unopened', 'wrong_item') THEN
                    v_restock_eligible := TRUE;
                END IF;
            END LOOP;

            v_event_note := 'Inspected as ' || p_inspection_condition || COALESCE(' — ' || NULLIF(TRIM(p_inspection_notes), ''), '');
        ELSIF p_action = 'dispatch_replacement' THEN
            IF v_ret.resolution_type NOT IN ('replacement', 'exchange') THEN
                RAISE EXCEPTION 'INVALID_RESOLUTION_TYPE: Replacement dispatch is only allowed for replacement/exchange returns.';
            END IF;
            IF v_ret.status NOT IN ('approved', 'overridden_approved', 'pickup_scheduled', 'in_transit', 'received_by_seller', 'inspected') THEN
                RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Cannot dispatch replacement from status %.', v_ret.status;
            END IF;

            -- Deduct replacement stock atomically & record movement
            FOR v_ri IN
                SELECT * FROM public.return_items
                WHERE return_request_id = p_return_id
                ORDER BY COALESCE(replacement_product_id, product_id) ASC, id ASC
            LOOP
                v_rep_product_id := COALESCE(v_ri.replacement_product_id, v_ri.product_id);
                IF v_rep_product_id IS NOT NULL THEN
                    SELECT * INTO v_product FROM public.products WHERE id = v_rep_product_id FOR UPDATE;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Replacement product % not found.', v_rep_product_id;
                    END IF;
                    IF COALESCE(v_product.track_inventory, TRUE) = TRUE THEN
                        IF (v_product.quantity - v_product.reserved_quantity) < v_ri.quantity THEN
                            RAISE EXCEPTION 'INSUFFICIENT_STOCK: Insufficient stock for replacement "%" (available %, requested %).',
                                v_product.name, GREATEST(0, v_product.quantity - v_product.reserved_quantity), v_ri.quantity;
                        END IF;

                        UPDATE public.products
                        SET quantity = quantity - v_ri.quantity,
                            updated_at = v_now
                        WHERE id = v_rep_product_id;

                        PERFORM public._append_inventory_movement(
                            v_rep_product_id, v_ret.shop_id, 'deduct', 'replacement_exchange',
                            -v_ri.quantity, 0,
                            v_product.quantity, v_product.quantity - v_ri.quantity,
                            v_product.reserved_quantity, v_product.reserved_quantity,
                            'return', p_return_id::TEXT,
                            p_actor_id, p_actor_role,
                            'return_replacement:' || p_return_id::TEXT || ':item:' || v_ri.id::TEXT,
                            COALESCE(NULLIF(TRIM(p_replacement_notes), ''), 'Replacement stock deducted')
                        );
                    END IF;
                END IF;

                UPDATE public.order_items
                SET replaced_quantity = replaced_quantity + v_ri.quantity
                WHERE id = v_ri.order_item_id;
            END LOOP;

            v_new_status := 'replacement_dispatched';
            v_event_note := COALESCE(NULLIF(TRIM(p_replacement_notes), ''), 'Replacement / exchange dispatched');
        ELSIF p_action = 'complete_replacement' THEN
            IF v_ret.status <> 'replacement_dispatched' THEN
                RAISE EXCEPTION 'INVALID_RETURN_TRANSITION: Cannot complete replacement from status %.', v_ret.status;
            END IF;
            v_new_status := 'completed';
            v_event_note := COALESCE(NULLIF(TRIM(p_notes), ''), 'Replacement / exchange completed');
        ELSE
            RAISE EXCEPTION 'INVALID_RETURN_ACTION: Unsupported return action %.', p_action;
        END IF;
    END IF;

    UPDATE public.return_requests
    SET status = v_new_status,
        reverse_courier_name = COALESCE(NULLIF(TRIM(p_reverse_courier_name), ''), reverse_courier_name),
        reverse_tracking_number = COALESCE(NULLIF(TRIM(p_reverse_tracking_number), ''), reverse_tracking_number),
        pickup_scheduled_at = CASE WHEN v_new_status = 'pickup_scheduled' THEN COALESCE(pickup_scheduled_at, v_now) ELSE pickup_scheduled_at END,
        received_at = CASE WHEN v_new_status = 'received_by_seller' THEN COALESCE(received_at, v_now) ELSE received_at END,
        inspection_condition = COALESCE(NULLIF(TRIM(p_inspection_condition), ''), inspection_condition),
        inspection_notes = COALESCE(NULLIF(TRIM(p_inspection_notes), ''), inspection_notes),
        inspected_by = CASE WHEN p_action = 'inspect' THEN p_actor_id ELSE inspected_by END,
        inspected_at = CASE WHEN p_action = 'inspect' THEN v_now ELSE inspected_at END,
        restock_eligible = COALESCE(v_restock_eligible, restock_eligible),
        replacement_shipment_id = COALESCE(p_replacement_shipment_id, replacement_shipment_id),
        replacement_notes = COALESCE(NULLIF(TRIM(p_replacement_notes), ''), replacement_notes),
        completed_at = CASE WHEN v_new_status = 'completed' THEN COALESCE(completed_at, v_now) ELSE completed_at END,
        updated_at = v_now
    WHERE id = p_return_id;

    INSERT INTO public.return_events (
        return_request_id, previous_status, new_status, actor_id, actor_role, notes
    ) VALUES (
        p_return_id, v_ret.status, v_new_status, p_actor_id, p_actor_role, v_event_note
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'returnId', v_ret.id,
        'returnNumber', v_ret.return_number,
        'status', v_new_status,
        'restockEligible', COALESCE(v_restock_eligible, v_ret.restock_eligible),
        'replacementShipmentId', COALESCE(p_replacement_shipment_id, v_ret.replacement_shipment_id)
    );
END;
$$;

-- ============================================================================
-- 6. TWO-PHASE REFUND RESERVATION (reserve_refund_atomic)
-- Guarantees:
--   - Amount <= (Captured/Paid - Already Refunded/Processing/Pending)
--   - Zero duplicate refunds under concurrent requests
--   - Proportional platform commission reversal & seller debit computation
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reserve_refund_atomic(
    p_order_id UUID,
    p_seller_order_id UUID DEFAULT NULL,
    p_return_request_id UUID DEFAULT NULL,
    p_dispute_id UUID DEFAULT NULL,
    p_items JSONB DEFAULT NULL,
    p_refund_amount NUMERIC DEFAULT NULL,
    p_shipping_refund_amount NUMERIC DEFAULT 0,
    p_refund_type TEXT DEFAULT 'return_partial',
    p_refund_channel TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT 'Refund requested',
    p_payout_destination JSONB DEFAULT '{}'::JSONB,
    p_actor_id UUID DEFAULT NULL,
    p_actor_role TEXT DEFAULT 'admin',
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
    v_payment RECORD;
    v_so RECORD;
    v_ret RECORD;
    v_existing RECORD;
    v_req_item RECORD;
    v_oi RECORD;
    v_shop RECORD;
    v_now TIMESTAMPTZ := NOW();

    v_has_payment BOOLEAN := FALSE;
    v_payment_id UUID := NULL;
    v_payment_gateway TEXT := 'razorpay';
    v_gateway_payment_id TEXT := NULL;
    v_payment_status TEXT := NULL;
    v_payment_amount NUMERIC(14,2) := 0;

    v_effective_so_id UUID := p_seller_order_id;
    v_has_so BOOLEAN := FALSE;
    v_so_shop_id UUID := NULL;
    v_so_seller_id UUID := NULL;
    v_so_total NUMERIC(14,2) := 0;
    v_so_comm_bps INTEGER := 1000;
    v_ret_so_id UUID := NULL;

    v_idem_key TEXT;
    v_captured_cap NUMERIC(14,2) := 0;
    v_already_refunded NUMERIC(14,2) := 0;
    v_remaining_refundable NUMERIC(14,2) := 0;
    v_target_amount NUMERIC(14,2) := 0;
    v_items_sum NUMERIC(14,2) := 0;
    v_comm_bps INTEGER := 1000;
    v_comm_reversed NUMERIC(14,2) := 0;
    v_seller_debit NUMERIC(14,2) := 0;
    v_so_share NUMERIC(14,2) := 0;
    v_so_comm_rev NUMERIC(14,2) := 0;
    v_effective_channel TEXT;
    v_refund_id UUID;
    v_refund_number TEXT;
    v_is_online_paid BOOLEAN := FALSE;
    v_items_json JSONB := '[]'::JSONB;
    v_qty_to_refund INTEGER;
    v_line_amt NUMERIC(14,2);
BEGIN
    SET LOCAL lock_timeout = '5s';

    -- 1. Lock parent order & payment rows first (deterministic lock hierarchy)
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    SELECT * INTO v_payment FROM public.payments WHERE order_id = p_order_id FOR UPDATE;
    IF FOUND THEN
        v_has_payment := TRUE;
        v_payment_id := v_payment.id;
        v_payment_gateway := COALESCE(v_payment.gateway, 'razorpay');
        v_gateway_payment_id := v_payment.gateway_payment_id;
        v_payment_status := v_payment.status;
        v_payment_amount := v_payment.amount::NUMERIC;
    END IF;

    v_idem_key := COALESCE(
        NULLIF(TRIM(p_idempotency_key), ''),
        'refund:' || p_order_id::TEXT || ':' || COALESCE(p_return_request_id::TEXT, p_dispute_id::TEXT, p_seller_order_id::TEXT, 'full')
    );

    -- 2. Idempotency replay check
    SELECT * INTO v_existing
    FROM public.refunds
    WHERE order_id = p_order_id AND idempotency_key = v_idem_key;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'refundId', v_existing.id,
            'refundNumber', v_existing.refund_number,
            'status', v_existing.status,
            'approvedAmount', v_existing.approved_amount,
            'currency', v_existing.currency,
            'refundChannel', v_existing.refund_channel,
            'isOnlinePaid', (v_existing.refund_channel = 'razorpay_original'),
            'gatewayPaymentId', v_gateway_payment_id,
            'gatewayRefundId', v_existing.gateway_refund_id
        );
    END IF;

    -- 3. Lock existing refunds for this order to prevent concurrent race over-refunds
    PERFORM 1 FROM public.refunds WHERE order_id = p_order_id FOR UPDATE;

    IF p_return_request_id IS NOT NULL THEN
        SELECT * INTO v_ret FROM public.return_requests WHERE id = p_return_request_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'RETURN_NOT_FOUND: Return request % not found.', p_return_request_id;
        END IF;
        v_ret_so_id := v_ret.seller_order_id;
        IF EXISTS (
            SELECT 1 FROM public.refunds
            WHERE return_request_id = p_return_request_id
              AND status IN ('pending', 'processing', 'succeeded')
        ) THEN
            RAISE EXCEPTION 'DUPLICATE_REFUND: A refund is already active or completed for return %.', v_ret.return_number;
        END IF;
    END IF;

    IF p_dispute_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.refunds
        WHERE dispute_id = p_dispute_id
          AND status IN ('pending', 'processing', 'succeeded')
    ) THEN
        RAISE EXCEPTION 'DUPLICATE_REFUND: A refund is already active or completed for this dispute.';
    END IF;

    v_effective_so_id := COALESCE(p_seller_order_id, v_ret_so_id);
    IF v_effective_so_id IS NOT NULL THEN
        SELECT * INTO v_so FROM public.seller_orders WHERE id = v_effective_so_id AND order_id = p_order_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller order % does not exist on order %.', v_effective_so_id, p_order_id;
        END IF;
        v_has_so := TRUE;
        v_so_shop_id := v_so.shop_id;
        v_so_seller_id := v_so.seller_id;
        v_so_total := v_so.total_amount::NUMERIC;
        v_so_comm_bps := COALESCE(v_so.commission_rate_bps, 1000);
    END IF;

    -- 4. Verify eligible captured payment cap
    IF v_has_payment
       AND v_payment_status IN ('paid', 'partially_refunded')
       AND NULLIF(TRIM(v_gateway_payment_id), '') IS NOT NULL THEN
        v_is_online_paid := TRUE;
        SELECT COALESCE(SUM(t.amount), v_payment_amount)::NUMERIC(14,2)
        INTO v_captured_cap
        FROM public.transactions t
        WHERE t.payment_id = v_payment_id
          AND t.type = 'capture'
          AND t.status = 'succeeded';
        v_captured_cap := LEAST(v_captured_cap, v_payment_amount);
    ELSIF v_order.payment_method = 'cod' AND v_order.payment_status IN ('paid', 'partially_refunded') THEN
        v_is_online_paid := FALSE;
        v_captured_cap := v_order.grand_total::NUMERIC;
    ELSE
        RAISE EXCEPTION 'PAYMENT_NOT_REFUNDABLE: Order % has no eligible captured payment to refund (payment_status=%).',
            v_order.order_number, v_order.payment_status;
    END IF;

    SELECT COALESCE(SUM(r.approved_amount), 0)::NUMERIC(14,2)
    INTO v_already_refunded
    FROM public.refunds r
    WHERE r.order_id = p_order_id
      AND r.status IN ('pending', 'processing', 'succeeded');

    v_remaining_refundable := GREATEST(0, v_captured_cap - v_already_refunded);
    IF v_remaining_refundable <= 0 THEN
        RAISE EXCEPTION 'REFUND_LIMIT_EXCEEDED: Order % has already been fully refunded (captured: %, refunded: %).',
            v_order.order_number, v_captured_cap, v_already_refunded;
    END IF;

    -- 5. Compute item breakdown & target refund amount
    IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0 THEN
        FOR v_req_item IN
            SELECT
                (elem->>'orderItemId')::UUID AS order_item_id,
                COALESCE((elem->>'quantity')::INTEGER, 0) AS req_qty
            FROM jsonb_array_elements(p_items) AS elem
            ORDER BY (elem->>'orderItemId')::UUID ASC
        LOOP
            SELECT oi.* INTO v_oi
            FROM public.order_items oi
            JOIN public.seller_orders so ON so.id = oi.seller_order_id
            WHERE oi.id = v_req_item.order_item_id
              AND so.order_id = p_order_id
              AND (NOT v_has_so OR so.id = v_effective_so_id)
            FOR UPDATE OF oi;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'ORDER_ITEM_NOT_FOUND: Order item % not found in order %.', v_req_item.order_item_id, p_order_id;
            END IF;

            v_qty_to_refund := v_req_item.req_qty;
            IF v_qty_to_refund <= 0 OR v_qty_to_refund > (v_oi.quantity - v_oi.refunded_quantity) THEN
                RAISE EXCEPTION 'INVALID_REFUND_QUANTITY: Quantity % exceeds remaining refundable quantity % for "%".',
                    v_qty_to_refund, (v_oi.quantity - v_oi.refunded_quantity), v_oi.product_name;
            END IF;

            v_line_amt := ROUND((v_oi.line_total::NUMERIC / v_oi.quantity) * v_qty_to_refund, 2);
            v_items_sum := v_items_sum + v_line_amt;
            v_items_json := v_items_json || jsonb_build_array(
                jsonb_build_object('orderItemId', v_oi.id, 'quantity', v_qty_to_refund, 'amount', v_line_amt)
            );
        END LOOP;
    ELSE
        -- Populate refund_items from all remaining un-refunded items in scope (full order or full package)
        FOR v_oi IN
            SELECT oi.*
            FROM public.order_items oi
            JOIN public.seller_orders so ON so.id = oi.seller_order_id
            WHERE so.order_id = p_order_id
              AND (NOT v_has_so OR so.id = v_effective_so_id)
              AND (oi.quantity - oi.refunded_quantity) > 0
            ORDER BY oi.id ASC
            FOR UPDATE OF oi
        LOOP
            v_qty_to_refund := v_oi.quantity - v_oi.refunded_quantity;
            v_line_amt := ROUND((v_oi.line_total::NUMERIC / v_oi.quantity) * v_qty_to_refund, 2);
            v_items_sum := v_items_sum + v_line_amt;
            v_items_json := v_items_json || jsonb_build_array(
                jsonb_build_object('orderItemId', v_oi.id, 'quantity', v_qty_to_refund, 'amount', v_line_amt)
            );
        END LOOP;
    END IF;

    IF p_refund_amount IS NOT NULL AND p_refund_amount > 0 THEN
        v_target_amount := ROUND(p_refund_amount, 2);
    ELSIF v_has_so THEN
        v_target_amount := LEAST(v_so_total, v_remaining_refundable);
    ELSIF v_items_sum > 0 AND p_refund_type NOT IN ('cancellation_full', 'admin_exception', 'timeout_auto') THEN
        v_target_amount := LEAST(ROUND(v_items_sum + COALESCE(p_shipping_refund_amount, 0), 2), v_remaining_refundable);
    ELSE
        v_target_amount := v_remaining_refundable;
    END IF;

    IF v_target_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_REFUND_AMOUNT: Refund amount must be greater than zero.';
    END IF;

    IF v_target_amount > v_remaining_refundable THEN
        RAISE EXCEPTION 'REFUND_LIMIT_EXCEEDED: Requested refund % exceeds remaining eligible captured balance %.',
            v_target_amount, v_remaining_refundable;
    END IF;

    IF v_has_so THEN
        SELECT * INTO v_shop FROM public.shops WHERE id = v_so_shop_id;
        v_comm_bps := COALESCE(v_so_comm_bps, v_shop.commission_rate_bps, 1000);
        v_comm_reversed := ROUND((v_target_amount * v_comm_bps) / 10000.0, 2);
        v_seller_debit := ROUND(v_target_amount - v_comm_reversed, 2);
    ELSE
        FOR v_so IN
            SELECT so.*, COALESCE(sh.commission_rate_bps, 1000) AS shop_bps
            FROM public.seller_orders so
            JOIN public.shops sh ON sh.id = so.shop_id
            WHERE so.order_id = p_order_id
            ORDER BY so.id ASC
        LOOP
            v_so_share := ROUND((v_so.total_amount::NUMERIC / GREATEST(1, v_order.grand_total::NUMERIC)) * v_target_amount, 2);
            v_so_comm_rev := ROUND((v_so_share * COALESCE(v_so.commission_rate_bps, v_so.shop_bps, 1000)) / 10000.0, 2);
            v_comm_reversed := v_comm_reversed + v_so_comm_rev;
        END LOOP;
        v_seller_debit := ROUND(v_target_amount - v_comm_reversed, 2);
    END IF;

    v_effective_channel := COALESCE(
        NULLIF(TRIM(p_refund_channel), ''),
        CASE WHEN v_is_online_paid THEN 'razorpay_original' ELSE 'cod_bank_payout' END
    );

    v_refund_number := 'RFD-' || TO_CHAR(v_now, 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    INSERT INTO public.refunds (
        refund_number, order_id, seller_order_id, payment_id, return_request_id, dispute_id,
        customer_id, shop_id, seller_id, refund_type, refund_channel, status,
        requested_amount, approved_amount, shipping_refund_amount,
        commission_reversed_amount, seller_debit_amount, currency,
        gateway, payout_destination, reason, idempotency_key,
        requested_by, approved_by
    ) VALUES (
        v_refund_number, p_order_id, v_effective_so_id, v_payment_id, p_return_request_id, p_dispute_id,
        v_order.user_id, v_so_shop_id, v_so_seller_id,
        COALESCE(NULLIF(TRIM(p_refund_type), ''), 'return_partial'),
        v_effective_channel,
        'processing',
        v_target_amount, v_target_amount, COALESCE(p_shipping_refund_amount, 0),
        v_comm_reversed, v_seller_debit, COALESCE(v_order.currency, 'INR'),
        v_payment_gateway,
        COALESCE(p_payout_destination, '{}'::JSONB),
        COALESCE(NULLIF(TRIM(p_reason), ''), 'Order refund'),
        v_idem_key,
        p_actor_id,
        CASE WHEN p_actor_role IN ('admin', 'shopkeeper') THEN p_actor_id ELSE NULL END
    ) RETURNING id INTO v_refund_id;

    IF jsonb_array_length(v_items_json) > 0 THEN
        INSERT INTO public.refund_items (refund_id, order_item_id, quantity, amount)
        SELECT
            v_refund_id,
            (elem->>'orderItemId')::UUID,
            (elem->>'quantity')::INTEGER,
            (elem->>'amount')::NUMERIC
        FROM jsonb_array_elements(v_items_json) AS elem;
    END IF;

    INSERT INTO public.refund_audit_logs (
        refund_id, order_id, action, previous_status, new_status, amount, actor_id, actor_role, notes
    ) VALUES (
        v_refund_id, p_order_id, 'reserved', NULL, 'processing', v_target_amount,
        p_actor_id, COALESCE(p_actor_role, 'system'),
        'Refund reserved within captured limit (' || v_remaining_refundable || ' remaining)'
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'refundId', v_refund_id,
        'refundNumber', v_refund_number,
        'status', 'processing',
        'approvedAmount', v_target_amount,
        'commissionReversedAmount', v_comm_reversed,
        'sellerDebitAmount', v_seller_debit,
        'currency', COALESCE(v_order.currency, 'INR'),
        'refundChannel', v_effective_channel,
        'isOnlinePaid', v_is_online_paid,
        'gatewayPaymentId', v_gateway_payment_id,
        'remainingRefundableAfter', ROUND(v_remaining_refundable - v_target_amount, 2)
    );
END;
$$;

-- ============================================================================
-- 7. FINALIZE REFUND ATOMIC (LEDGER + INVENTORY + SELLER BALANCE + RETURN LINK)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.finalize_refund_atomic(
    p_refund_id UUID,
    p_gateway_refund_id TEXT DEFAULT NULL,
    p_manual_payout_reference TEXT DEFAULT NULL,
    p_refund_status TEXT DEFAULT 'succeeded',
    p_restock BOOLEAN DEFAULT FALSE,
    p_movement_type TEXT DEFAULT 'refund_restock',
    p_actor_id UUID DEFAULT NULL,
    p_actor_role TEXT DEFAULT 'system',
    p_notes TEXT DEFAULT NULL,
    p_gateway_response JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_refund RECORD;
    v_order RECORD;
    v_payment RECORD;
    v_has_payment BOOLEAN := FALSE;
    v_payment_id UUID := NULL;
    v_payment_currency CHAR(3) := 'INR';
    v_payment_gateway VARCHAR(50) := 'razorpay';
    v_payment_amount NUMERIC(14,2) := 0;
    v_so RECORD;
    v_ri RECORD;
    v_oi RECORD;
    v_product RECORD;
    v_bal RECORD;
    v_now TIMESTAMPTZ := NOW();

    v_tx_id UUID := NULL;
    v_final_status TEXT;
    v_total_captured NUMERIC(14,2) := 0;
    v_total_refunded_succeeded NUMERIC(14,2) := 0;
    v_new_payment_status TEXT;
    v_restocked_units INTEGER := 0;
    v_refunded_units INTEGER := 0;
    v_qty_to_restock INTEGER := 0;
    v_bal_after NUMERIC(14,2) := 0;
    v_seller_debit NUMERIC(14,2);
    v_comm_rev NUMERIC(14,2);
    v_so_share NUMERIC(14,2);
    v_so_comm_rev NUMERIC(14,2);
    v_so_debit NUMERIC(14,2);
    v_all_items_returned BOOLEAN := FALSE;
    v_total_so INTEGER;
    v_returned_so INTEGER;
    v_cancelled_so INTEGER;
    v_new_order_status TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_refund FROM public.refunds WHERE id = p_refund_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'REFUND_NOT_FOUND: Refund % does not exist.', p_refund_id;
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = v_refund.order_id FOR UPDATE;
    IF v_refund.payment_id IS NOT NULL THEN
        SELECT * INTO v_payment FROM public.payments WHERE id = v_refund.payment_id FOR UPDATE;
        IF FOUND THEN
            v_has_payment := TRUE;
            v_payment_id := v_payment.id;
            v_payment_currency := v_payment.currency;
            v_payment_gateway := v_payment.gateway;
            v_payment_amount := v_payment.amount::NUMERIC;
        END IF;
    END IF;
    SELECT * INTO v_refund FROM public.refunds WHERE id = p_refund_id FOR UPDATE;

    IF v_refund.status = 'succeeded' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'refundId', v_refund.id,
            'refundNumber', v_refund.refund_number,
            'status', v_refund.status,
            'paymentStatus', v_order.payment_status,
            'orderStatus', v_order.status,
            'restockedUnits', 0
        );
    END IF;

    v_final_status := CASE
        WHEN LOWER(TRIM(COALESCE(p_refund_status, 'succeeded'))) IN ('succeeded', 'processed') THEN 'succeeded'
        WHEN LOWER(TRIM(p_refund_status)) = 'pending' THEN 'pending'
        ELSE 'succeeded'
    END;

    -- 1. Insert immutable transaction ledger row if online payment exists
    IF v_has_payment THEN
        INSERT INTO public.transactions (
            payment_id, currency, gateway, gateway_transaction_id,
            type, status, amount, idempotency_key, gateway_response, notes, processed_at, created_at, updated_at
        ) VALUES (
            v_payment_id, v_payment_currency, v_payment_gateway,
            NULLIF(TRIM(p_gateway_refund_id), ''),
            'refund',
            CASE WHEN v_final_status = 'succeeded' THEN 'succeeded' ELSE 'pending' END,
            GREATEST(1, ROUND(v_refund.approved_amount)::BIGINT),
            'refund_tx:' || v_refund.id::TEXT,
            COALESCE(p_gateway_response, '{}'::JSONB),
            v_refund.reason, v_now, v_now, v_now
        )
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_tx_id;

        IF v_tx_id IS NULL THEN
            SELECT id INTO v_tx_id
            FROM public.transactions
            WHERE payment_id = v_payment_id
              AND (idempotency_key = 'refund_tx:' || v_refund.id::TEXT
                   OR (NULLIF(TRIM(p_gateway_refund_id), '') IS NOT NULL AND gateway_transaction_id = p_gateway_refund_id AND type = 'refund'))
            LIMIT 1;
        END IF;
    END IF;

    -- 2. Apply item-level refunded quantities & policy-driven restock
    FOR v_ri IN
        SELECT ri.*, oi.product_id, oi.quantity AS orig_qty, oi.refunded_quantity, oi.restocked_quantity, so.shop_id
        FROM public.refund_items ri
        JOIN public.order_items oi ON oi.id = ri.order_item_id
        JOIN public.seller_orders so ON so.id = oi.seller_order_id
        WHERE ri.refund_id = p_refund_id
        ORDER BY oi.product_id ASC NULLS LAST, ri.id ASC
        FOR UPDATE OF oi
    LOOP
        UPDATE public.order_items
        SET refunded_quantity = LEAST(quantity, refunded_quantity + v_ri.quantity),
            returned_quantity = CASE
                WHEN v_refund.return_request_id IS NOT NULL THEN LEAST(quantity, returned_quantity + v_ri.quantity)
                ELSE returned_quantity
            END
        WHERE id = v_ri.order_item_id;

        v_refunded_units := v_refunded_units + v_ri.quantity;

        IF p_restock AND v_ri.product_id IS NOT NULL THEN
            v_qty_to_restock := LEAST(v_ri.quantity, GREATEST(0, v_ri.orig_qty - v_ri.restocked_quantity));
            IF v_qty_to_restock > 0 THEN
                SELECT * INTO v_product FROM public.products WHERE id = v_ri.product_id FOR UPDATE;
                IF FOUND AND COALESCE(v_product.track_inventory, TRUE) = TRUE THEN
                    UPDATE public.products
                    SET quantity = quantity + v_qty_to_restock,
                        updated_at = v_now
                    WHERE id = v_ri.product_id;

                    UPDATE public.order_items
                    SET restocked_quantity = LEAST(quantity, restocked_quantity + v_qty_to_restock)
                    WHERE id = v_ri.order_item_id;

                    UPDATE public.refund_items SET restock_applied = TRUE WHERE id = v_ri.id;

                    PERFORM public._append_inventory_movement(
                        v_ri.product_id, v_ri.shop_id,
                        CASE WHEN p_movement_type IN ('refund_restock', 'return_restock') THEN p_movement_type ELSE 'refund_restock' END,
                        v_refund.reason,
                        v_qty_to_restock, 0,
                        v_product.quantity, v_product.quantity + v_qty_to_restock,
                        v_product.reserved_quantity, v_product.reserved_quantity,
                        'refund', v_refund.id::TEXT,
                        p_actor_id, COALESCE(p_actor_role, 'system'),
                        'refund_finalize:' || v_refund.id::TEXT || ':item:' || v_ri.order_item_id::TEXT,
                        COALESCE(p_notes, v_refund.reason)
                    );

                    v_restocked_units := v_restocked_units + v_qty_to_restock;
                END IF;
            END IF;
        END IF;
    END LOOP;

    -- 3. Update refund record
    UPDATE public.refunds
    SET status = v_final_status,
        transaction_id = COALESCE(v_tx_id, transaction_id),
        gateway_refund_id = COALESCE(NULLIF(TRIM(p_gateway_refund_id), ''), gateway_refund_id),
        manual_payout_reference = COALESCE(NULLIF(TRIM(p_manual_payout_reference), ''), manual_payout_reference),
        restock_applied = (v_restocked_units > 0),
        processed_by = COALESCE(p_actor_id, processed_by),
        processed_at = COALESCE(processed_at, v_now),
        updated_at = v_now
    WHERE id = p_refund_id;

    -- 4. Update order & payment payment_status
    IF v_has_payment THEN
        v_total_captured := v_payment_amount;
    ELSE
        v_total_captured := v_order.grand_total::NUMERIC;
    END IF;

    SELECT COALESCE(SUM(approved_amount), 0)::NUMERIC(14,2)
    INTO v_total_refunded_succeeded
    FROM public.refunds
    WHERE order_id = v_order.id AND status = 'succeeded';

    v_new_payment_status := CASE
        WHEN v_total_refunded_succeeded >= v_total_captured THEN 'refunded'
        WHEN v_total_refunded_succeeded > 0 THEN 'partially_refunded'
        ELSE v_order.payment_status
    END;

    IF v_new_payment_status IS DISTINCT FROM v_order.payment_status THEN
        UPDATE public.orders
        SET payment_status = v_new_payment_status, updated_at = v_now
        WHERE id = v_order.id;

        IF v_has_payment THEN
            UPDATE public.payments
            SET status = v_new_payment_status,
                metadata = COALESCE(metadata, '{}'::JSONB) || jsonb_build_object('refund_required', FALSE),
                updated_at = v_now
            WHERE id = v_payment_id;
        END IF;
    END IF;

    -- 5. Update return request & seller order returned status if applicable
    IF v_refund.return_request_id IS NOT NULL AND v_final_status = 'succeeded' THEN
        UPDATE public.return_requests
        SET status = 'completed',
            approved_refund_amount = v_refund.approved_amount,
            restock_applied = (v_restocked_units > 0) OR restock_applied,
            completed_at = COALESCE(completed_at, v_now),
            updated_at = v_now
        WHERE id = v_refund.return_request_id;

        INSERT INTO public.return_events (
            return_request_id, previous_status, new_status, actor_id, actor_role, notes
        ) VALUES (
            v_refund.return_request_id, 'refund_initiated', 'completed', p_actor_id, COALESCE(p_actor_role, 'system'),
            'Refund ' || v_refund.refund_number || ' settled (' || v_refund.approved_amount || ' ' || v_refund.currency || ')'
        );
    END IF;

    IF v_refund.seller_order_id IS NOT NULL AND v_refund.return_request_id IS NOT NULL AND v_final_status = 'succeeded' THEN
        SELECT NOT EXISTS (
            SELECT 1 FROM public.order_items oi
            WHERE oi.seller_order_id = v_refund.seller_order_id
              AND oi.refunded_quantity < oi.quantity
        ) INTO v_all_items_returned;

        IF v_all_items_returned THEN
            SELECT * INTO v_so FROM public.seller_orders WHERE id = v_refund.seller_order_id FOR UPDATE;
            IF v_so.status = 'delivered' THEN
                UPDATE public.seller_orders
                SET status = 'returned', returned_at = v_now, updated_at = v_now
                WHERE id = v_so.id;

                INSERT INTO public.order_status_history (
                    seller_order_id, previous_status, new_status, changed_by, reason
                ) VALUES (
                    v_so.id, v_so.status, 'returned', p_actor_id, 'Return & refund completed'
                );

                SELECT COUNT(*), COUNT(*) FILTER (WHERE status = 'returned'), COUNT(*) FILTER (WHERE status IN ('cancelled', 'rejected'))
                INTO v_total_so, v_returned_so, v_cancelled_so
                FROM public.seller_orders WHERE order_id = v_order.id;

                v_new_order_status := CASE
                    WHEN v_returned_so = v_total_so THEN 'returned'
                    WHEN v_returned_so > 0 THEN 'partially_returned'
                    ELSE v_order.status
                END;

                IF v_new_order_status IS DISTINCT FROM v_order.status THEN
                    UPDATE public.orders SET status = v_new_order_status, updated_at = v_now WHERE id = v_order.id;
                    INSERT INTO public.order_status_history (
                        order_id, previous_status, new_status, changed_by, reason
                    ) VALUES (
                        v_order.id, v_order.status, v_new_order_status, p_actor_id, 'Order updated after return completion'
                    );
                END IF;
            END IF;
        END IF;
    END IF;

    -- 6. Adjust seller balance & platform commission idempotently
    IF v_final_status = 'succeeded' THEN
        IF v_refund.shop_id IS NOT NULL AND v_refund.seller_id IS NOT NULL THEN
            IF v_refund.seller_order_id IS NOT NULL THEN
                PERFORM public.record_seller_order_sale_atomic(v_refund.seller_order_id, FALSE, p_actor_id);
            END IF;

            INSERT INTO public.seller_balances (shop_id, seller_id, currency)
            VALUES (v_refund.shop_id, v_refund.seller_id, v_refund.currency)
            ON CONFLICT (shop_id) DO NOTHING;

            SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = v_refund.shop_id FOR UPDATE;

            v_comm_rev := COALESCE(v_refund.commission_reversed_amount, 0);
            v_seller_debit := COALESCE(v_refund.seller_debit_amount, v_refund.approved_amount - v_comm_rev);

            IF NOT EXISTS (
                SELECT 1 FROM public.seller_ledger_entries
                WHERE idempotency_key = 'refund_debit:' || v_refund.id::TEXT
            ) THEN
                UPDATE public.seller_balances
                SET pending_balance = CASE
                        WHEN pending_balance >= v_seller_debit THEN pending_balance - v_seller_debit
                        ELSE 0
                    END,
                    available_balance = CASE
                        WHEN pending_balance >= v_seller_debit THEN available_balance
                        ELSE available_balance - (v_seller_debit - pending_balance)
                    END,
                    total_refunded = total_refunded + v_refund.approved_amount,
                    total_commission_reversed = total_commission_reversed + v_comm_rev,
                    updated_at = v_now
                WHERE shop_id = v_refund.shop_id
                RETURNING (available_balance + pending_balance) INTO v_bal_after;

                INSERT INTO public.seller_ledger_entries (
                    shop_id, seller_id, order_id, seller_order_id, refund_id, entry_type,
                    gross_amount, commission_amount, net_amount, balance_after,
                    currency, idempotency_key, notes, created_by
                ) VALUES (
                    v_refund.shop_id, v_refund.seller_id, v_refund.order_id, v_refund.seller_order_id, v_refund.id,
                    'refund_debit',
                    -v_refund.approved_amount, 0, -v_seller_debit, v_bal_after,
                    v_refund.currency, 'refund_debit:' || v_refund.id::TEXT,
                    'Seller debit for refund ' || v_refund.refund_number, p_actor_id
                );

                IF v_comm_rev > 0 THEN
                    INSERT INTO public.seller_ledger_entries (
                        shop_id, seller_id, order_id, seller_order_id, refund_id, entry_type,
                        gross_amount, commission_amount, net_amount, balance_after,
                        currency, idempotency_key, notes, created_by
                    ) VALUES (
                        v_refund.shop_id, v_refund.seller_id, v_refund.order_id, v_refund.seller_order_id, v_refund.id,
                        'commission_reversal_credit',
                        0, -v_comm_rev, 0, v_bal_after,
                        v_refund.currency, 'comm_rev:' || v_refund.id::TEXT,
                        'Platform commission reversed for refund ' || v_refund.refund_number, p_actor_id
                    );
                END IF;
            END IF;
        ELSE
            -- Full-order refund across 1 or more seller_orders
            FOR v_so IN
                SELECT so.*, COALESCE(sh.commission_rate_bps, 1000) AS shop_bps
                FROM public.seller_orders so
                JOIN public.shops sh ON sh.id = so.shop_id
                WHERE so.order_id = v_refund.order_id
                ORDER BY so.id ASC
            LOOP
                PERFORM public.record_seller_order_sale_atomic(v_so.id, FALSE, p_actor_id);

                INSERT INTO public.seller_balances (shop_id, seller_id, currency)
                VALUES (v_so.shop_id, v_so.seller_id, v_refund.currency)
                ON CONFLICT (shop_id) DO NOTHING;

                SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = v_so.shop_id FOR UPDATE;

                v_so_share := ROUND((v_so.total_amount::NUMERIC / GREATEST(1, v_order.grand_total::NUMERIC)) * v_refund.approved_amount, 2);
                v_so_comm_rev := ROUND((v_so_share * COALESCE(v_so.commission_rate_bps, v_so.shop_bps, 1000)) / 10000.0, 2);
                v_so_debit := ROUND(v_so_share - v_so_comm_rev, 2);

                IF v_so_share > 0 AND NOT EXISTS (
                    SELECT 1 FROM public.seller_ledger_entries
                    WHERE idempotency_key = 'refund_debit:' || v_refund.id::TEXT || ':' || v_so.id::TEXT
                ) THEN
                    UPDATE public.seller_balances
                    SET pending_balance = CASE
                            WHEN pending_balance >= v_so_debit THEN pending_balance - v_so_debit
                            ELSE 0
                        END,
                        available_balance = CASE
                            WHEN pending_balance >= v_so_debit THEN available_balance
                            ELSE available_balance - (v_so_debit - pending_balance)
                        END,
                        total_refunded = total_refunded + v_so_share,
                        total_commission_reversed = total_commission_reversed + v_so_comm_rev,
                        updated_at = v_now
                    WHERE shop_id = v_so.shop_id
                    RETURNING (available_balance + pending_balance) INTO v_bal_after;

                    INSERT INTO public.seller_ledger_entries (
                        shop_id, seller_id, order_id, seller_order_id, refund_id, entry_type,
                        gross_amount, commission_amount, net_amount, balance_after,
                        currency, idempotency_key, notes, created_by
                    ) VALUES (
                        v_so.shop_id, v_so.seller_id, v_refund.order_id, v_so.id, v_refund.id,
                        'refund_debit',
                        -v_so_share, 0, -v_so_debit, v_bal_after,
                        v_refund.currency, 'refund_debit:' || v_refund.id::TEXT || ':' || v_so.id::TEXT,
                        'Seller debit for full-order refund ' || v_refund.refund_number, p_actor_id
                    );

                    IF v_so_comm_rev > 0 THEN
                        INSERT INTO public.seller_ledger_entries (
                            shop_id, seller_id, order_id, seller_order_id, refund_id, entry_type,
                            gross_amount, commission_amount, net_amount, balance_after,
                            currency, idempotency_key, notes, created_by
                        ) VALUES (
                            v_so.shop_id, v_so.seller_id, v_refund.order_id, v_so.id, v_refund.id,
                            'commission_reversal_credit',
                            0, -v_so_comm_rev, 0, v_bal_after,
                            v_refund.currency, 'comm_rev:' || v_refund.id::TEXT || ':' || v_so.id::TEXT,
                            'Platform commission reversed for full-order refund ' || v_refund.refund_number, p_actor_id
                        );
                    END IF;
                END IF;
            END LOOP;
        END IF;
    END IF;

    INSERT INTO public.refund_audit_logs (
        refund_id, order_id, action, previous_status, new_status, amount, actor_id, actor_role, notes
    ) VALUES (
        v_refund.id, v_refund.order_id, 'finalized', v_refund.status, v_final_status, v_refund.approved_amount,
        p_actor_id, COALESCE(p_actor_role, 'system'),
        COALESCE(NULLIF(TRIM(p_notes), ''), 'Refund finalized (' || COALESCE(p_gateway_refund_id, p_manual_payout_reference, 'internal') || ')')
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'refundId', v_refund.id,
        'refundNumber', v_refund.refund_number,
        'status', v_final_status,
        'transactionId', v_tx_id,
        'paymentStatus', COALESCE(v_new_payment_status, v_order.payment_status),
        'orderStatus', COALESCE(v_new_order_status, v_order.status),
        'refundedUnits', v_refunded_units,
        'restockedUnits', v_restocked_units,
        'commissionReversedAmount', v_refund.commission_reversed_amount,
        'sellerDebitAmount', v_refund.seller_debit_amount
    );
END;
$$;

-- ============================================================================
-- 8. MARK REFUND EXCEPTION ATOMIC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.mark_refund_exception_atomic(
    p_refund_id UUID,
    p_failure_code TEXT DEFAULT NULL,
    p_failure_message TEXT DEFAULT NULL,
    p_actor_id UUID DEFAULT NULL,
    p_actor_role TEXT DEFAULT 'system'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_refund RECORD;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_refund FROM public.refunds WHERE id = p_refund_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'REFUND_NOT_FOUND: Refund % not found.', p_refund_id;
    END IF;

    UPDATE public.refunds
    SET status = 'exception',
        failure_code = COALESCE(NULLIF(TRIM(p_failure_code), ''), 'GATEWAY_REFUND_FAILED'),
        failure_message = COALESCE(NULLIF(TRIM(p_failure_message), ''), 'Gateway refund request failed'),
        retry_count = retry_count + 1,
        updated_at = v_now
    WHERE id = p_refund_id;

    IF v_refund.payment_id IS NOT NULL THEN
        UPDATE public.payments
        SET metadata = COALESCE(metadata, '{}'::JSONB) || jsonb_build_object(
            'refund_required', TRUE,
            'last_refund_exception_id', p_refund_id,
            'last_refund_exception_reason', COALESCE(p_failure_message, 'Gateway refund failed')
        ),
        updated_at = v_now
        WHERE id = v_refund.payment_id;
    END IF;

    INSERT INTO public.refund_audit_logs (
        refund_id, order_id, action, previous_status, new_status, amount, actor_id, actor_role, notes
    ) VALUES (
        v_refund.id, v_refund.order_id, 'exception_recorded', v_refund.status, 'exception', v_refund.approved_amount,
        p_actor_id, COALESCE(p_actor_role, 'system'),
        COALESCE(p_failure_message, 'Gateway refund failed; escalated to exception queue')
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'refundId', v_refund.id,
        'refundNumber', v_refund.refund_number,
        'status', 'exception',
        'retryCount', v_refund.retry_count + 1
    );
END;
$$;

-- ============================================================================
-- 9. DISPUTES: CREATE, MESSAGE & RESOLVE (WITH ADMIN OVERRIDE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_dispute_atomic(
    p_order_id UUID,
    p_seller_order_id UUID DEFAULT NULL,
    p_return_request_id UUID DEFAULT NULL,
    p_refund_id UUID DEFAULT NULL,
    p_customer_id UUID DEFAULT NULL,
    p_user_role TEXT DEFAULT 'user',
    p_category TEXT DEFAULT 'other',
    p_title TEXT DEFAULT '',
    p_description TEXT DEFAULT '',
    p_claimed_amount NUMERIC DEFAULT 0,
    p_priority TEXT DEFAULT 'normal',
    p_evidence JSONB DEFAULT '[]'::JSONB,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
    v_so RECORD;
    v_ret RECORD;
    v_existing RECORD;
    v_ev RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_idem_key TEXT;
    v_dispute_id UUID;
    v_dispute_number TEXT;
    v_msg_id UUID;
    v_ret_so_id UUID := NULL;
    v_effective_so_id UUID := p_seller_order_id;
    v_shop_id UUID := NULL;
    v_seller_id UUID := NULL;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_idem_key := COALESCE(NULLIF(TRIM(p_idempotency_key), ''), 'dsp:' || p_order_id::TEXT || ':' || gen_random_uuid()::TEXT);

    SELECT * INTO v_existing
    FROM public.disputes
    WHERE customer_id = p_customer_id AND idempotency_key = v_idem_key;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'disputeId', v_existing.id,
            'disputeNumber', v_existing.dispute_number,
            'status', v_existing.status
        );
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist.', p_order_id;
    END IF;

    IF p_user_role <> 'admin' AND v_order.user_id <> p_customer_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not own this order.';
    END IF;

    IF p_return_request_id IS NOT NULL THEN
        SELECT * INTO v_ret FROM public.return_requests WHERE id = p_return_request_id FOR UPDATE;
        IF NOT FOUND OR v_ret.order_id <> p_order_id THEN
            RAISE EXCEPTION 'RETURN_NOT_FOUND: Return request % not found on order %.', p_return_request_id, p_order_id;
        END IF;
        v_ret_so_id := v_ret.seller_order_id;
        UPDATE public.return_requests SET status = 'disputed', updated_at = v_now
        WHERE id = p_return_request_id AND status = 'rejected';
        INSERT INTO public.return_events (
            return_request_id, previous_status, new_status, actor_id, actor_role, notes
        ) VALUES (
            p_return_request_id, v_ret.status, 'disputed', p_customer_id, 'customer', 'Customer raised a dispute'
        );
    END IF;

    v_effective_so_id := COALESCE(p_seller_order_id, v_ret_so_id);
    IF v_effective_so_id IS NOT NULL THEN
        SELECT * INTO v_so FROM public.seller_orders WHERE id = v_effective_so_id AND order_id = p_order_id;
        IF FOUND THEN
            v_shop_id := v_so.shop_id;
            v_seller_id := v_so.seller_id;
        END IF;
    END IF;

    v_dispute_number := 'DSP-' || TO_CHAR(v_now, 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    INSERT INTO public.disputes (
        dispute_number, order_id, seller_order_id, return_request_id, refund_id,
        customer_id, shop_id, seller_id, category, title, description,
        claimed_amount, currency, status, priority, idempotency_key
    ) VALUES (
        v_dispute_number, p_order_id, v_effective_so_id, p_return_request_id, p_refund_id,
        v_order.user_id, v_shop_id, v_seller_id,
        p_category, TRIM(p_title), TRIM(p_description),
        LEAST(COALESCE(p_claimed_amount, 0), v_order.grand_total::NUMERIC),
        COALESCE(v_order.currency, 'INR'),
        'open',
        COALESCE(NULLIF(TRIM(p_priority), ''), 'normal'),
        v_idem_key
    ) RETURNING id INTO v_dispute_id;

    INSERT INTO public.dispute_messages (
        dispute_id, sender_id, sender_role, message, is_internal_admin_note
    ) VALUES (
        v_dispute_id, p_customer_id,
        CASE WHEN p_user_role IN ('admin', 'shopkeeper') THEN p_user_role ELSE 'customer' END,
        TRIM(p_description), FALSE
    ) RETURNING id INTO v_msg_id;

    IF p_evidence IS NOT NULL AND jsonb_typeof(p_evidence) = 'array' THEN
        FOR v_ev IN
            SELECT elem->>'imageUrl' AS image_url, elem->>'publicId' AS public_id, elem->>'caption' AS caption
            FROM jsonb_array_elements(p_evidence) AS elem
        LOOP
            IF COALESCE(TRIM(v_ev.image_url), '') <> '' THEN
                INSERT INTO public.dispute_evidence (
                    dispute_id, message_id, uploaded_by, uploader_role, image_url, public_id, caption
                ) VALUES (
                    v_dispute_id, v_msg_id, p_customer_id, 'customer',
                    v_ev.image_url, v_ev.public_id, v_ev.caption
                );
            END IF;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'disputeId', v_dispute_id,
        'disputeNumber', v_dispute_number,
        'orderId', p_order_id,
        'orderNumber', v_order.order_number,
        'customerId', v_order.user_id,
        'sellerId', v_seller_id,
        'status', 'open',
        'claimedAmount', LEAST(COALESCE(p_claimed_amount, 0), v_order.grand_total::NUMERIC),
        'currency', COALESCE(v_order.currency, 'INR')
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_dispute_atomic(
    p_dispute_id UUID,
    p_admin_id UUID,
    p_outcome TEXT,
    p_resolution_notes TEXT,
    p_resolved_amount NUMERIC DEFAULT NULL,
    p_override_return_decision BOOLEAN DEFAULT FALSE,
    p_refund_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_dispute RECORD;
    v_ret RECORD;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_dispute FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'DISPUTE_NOT_FOUND: Dispute % does not exist.', p_dispute_id;
    END IF;

    IF p_outcome NOT IN ('resolved_customer_favor', 'resolved_seller_favor', 'resolved_partial_refund', 'resolved_replacement', 'closed') THEN
        RAISE EXCEPTION 'INVALID_DISPUTE_OUTCOME: Unsupported outcome %.', p_outcome;
    END IF;

    IF NULLIF(TRIM(p_resolution_notes), '') IS NULL THEN
        RAISE EXCEPTION 'RESOLUTION_NOTES_REQUIRED: Resolution notes are mandatory.';
    END IF;

    UPDATE public.disputes
    SET status = p_outcome,
        resolution_notes = TRIM(p_resolution_notes),
        resolved_amount = COALESCE(p_resolved_amount, resolved_amount),
        resolved_by = p_admin_id,
        resolved_at = v_now,
        override_return_decision = COALESCE(p_override_return_decision, FALSE),
        refund_id = COALESCE(p_refund_id, refund_id),
        updated_at = v_now
    WHERE id = p_dispute_id;

    IF p_override_return_decision AND v_dispute.return_request_id IS NOT NULL THEN
        SELECT * INTO v_ret FROM public.return_requests WHERE id = v_dispute.return_request_id FOR UPDATE;
        IF FOUND AND v_ret.status IN ('rejected', 'disputed') THEN
            UPDATE public.return_requests
            SET status = 'overridden_approved',
                admin_override_reason = TRIM(p_resolution_notes),
                overridden_by = p_admin_id,
                overridden_at = v_now,
                approved_refund_amount = COALESCE(p_resolved_amount, requested_refund_amount),
                updated_at = v_now
            WHERE id = v_ret.id;

            INSERT INTO public.return_events (
                return_request_id, previous_status, new_status, actor_id, actor_role, notes
            ) VALUES (
                v_ret.id, v_ret.status, 'overridden_approved', p_admin_id, 'admin',
                'Dispute resolved with return override: ' || TRIM(p_resolution_notes)
            );
        END IF;
    END IF;

    INSERT INTO public.dispute_messages (
        dispute_id, sender_id, sender_role, message, is_internal_admin_note
    ) VALUES (
        p_dispute_id, p_admin_id, 'admin',
        'Dispute resolved (' || p_outcome || '): ' || TRIM(p_resolution_notes), FALSE
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'disputeId', v_dispute.id,
        'disputeNumber', v_dispute.dispute_number,
        'orderId', v_dispute.order_id,
        'customerId', v_dispute.customer_id,
        'sellerId', v_dispute.seller_id,
        'status', p_outcome,
        'resolvedAmount', COALESCE(p_resolved_amount, v_dispute.resolved_amount)
    );
END;
$$;

-- ============================================================================
-- 10. GRANT EXECUTE ONLY TO SERVICE_ROLE
-- ============================================================================
REVOKE ALL ON FUNCTION public.record_seller_order_sale_atomic(UUID, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_seller_order_sale_atomic(UUID, BOOLEAN, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.cancel_seller_order_atomic(UUID, UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_seller_order_atomic(UUID, UUID, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.create_return_request_atomic(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, JSONB, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_return_request_atomic(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, JSONB, TEXT, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.review_return_request_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_return_request_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) TO service_role;

REVOKE ALL ON FUNCTION public.process_return_step_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_return_step_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_refund_atomic(UUID, UUID, UUID, UUID, JSONB, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, JSONB, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_refund_atomic(UUID, UUID, UUID, UUID, JSONB, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, JSONB, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_refund_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT, UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_refund_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT, UUID, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.mark_refund_exception_atomic(UUID, TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_refund_exception_atomic(UUID, TEXT, TEXT, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.create_dispute_atomic(UUID, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_dispute_atomic(UUID, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, JSONB, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.resolve_dispute_atomic(UUID, UUID, TEXT, TEXT, NUMERIC, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_dispute_atomic(UUID, UUID, TEXT, TEXT, NUMERIC, BOOLEAN, UUID) TO service_role;
