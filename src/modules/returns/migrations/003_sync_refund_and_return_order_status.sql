-- ============================================================================
-- DEEDA-MART: SYNC ORDER, PACKAGE & RETURN STATUS ON REFUND SETTLEMENT
-- Migration: 003_sync_refund_and_return_order_status.sql
--
-- Fixes:
--   1. Adds 'partially_returned' to public.seller_orders(status) check constraint.
--   2. Creates public.reconcile_order_return_and_refund_status(...) helper so any
--      settled refund (return-linked, direct customer/admin refund, dispute refund,
--      full-order refund with seller_order_id NULL, or partial item refund)
--      deterministically transitions delivered seller_orders and parent orders to
--      'returned' or 'partially_returned'.
--   3. Updates finalize_refund_atomic and restock_order_refund_atomic to call
--      reconcile_order_return_and_refund_status(...).
--   4. Backfills existing orders & return_requests whose refunds already settled.
-- ============================================================================

-- 1. EXPAND seller_orders_status_check TO INCLUDE 'partially_returned'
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
        'returned',
        'partially_returned'
    ));

-- 2. SHARED ATOMIC ORDER & PACKAGE RETURN STATUS RECONCILER
CREATE OR REPLACE FUNCTION public.reconcile_order_return_and_refund_status(
    p_order_id UUID,
    p_actor_id UUID DEFAULT NULL,
    p_reason TEXT DEFAULT 'Order status updated after return/refund settlement'
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
    v_so RECORD;
    v_ret RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_reason TEXT := COALESCE(NULLIF(TRIM(p_reason), ''), 'Order status updated after return/refund settlement');

    v_order_full_refund BOOLEAN := FALSE;
    v_so_full_refund BOOLEAN := FALSE;
    v_any_item_refunded BOOLEAN := FALSE;
    v_all_items_refunded BOOLEAN := FALSE;
    v_target_so_status TEXT;

    v_total_so INTEGER := 0;
    v_returned_full_so INTEGER := 0;
    v_returned_partial_so INTEGER := 0;
    v_delivered_so INTEGER := 0;
    v_shipped_so INTEGER := 0;
    v_cancelled_or_rejected_so INTEGER := 0;
    v_processing_so INTEGER := 0;
    v_placed_or_accepted_so INTEGER := 0;
    v_pending_so INTEGER := 0;
    v_new_order_status TEXT;
BEGIN
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    -- Check if the parent order has a full-order succeeded refund covering grand_total
    SELECT COALESCE(SUM(r.approved_amount), 0) >= GREATEST(1, v_order.grand_total::NUMERIC)
    INTO v_order_full_refund
    FROM public.refunds r
    WHERE r.order_id = p_order_id
      AND r.status = 'succeeded';

    -- Inspect delivered / partially_returned seller packages in deterministic UUID order
    FOR v_so IN
        SELECT *
        FROM public.seller_orders
        WHERE order_id = p_order_id
        ORDER BY id ASC
        FOR UPDATE
    LOOP
        IF v_so.status IN ('delivered', 'partially_returned') THEN
            SELECT
                EXISTS (
                    SELECT 1 FROM public.order_items oi
                    WHERE oi.seller_order_id = v_so.id
                      AND GREATEST(oi.refunded_quantity, oi.returned_quantity) > 0
                ),
                (
                    EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.seller_order_id = v_so.id)
                    AND NOT EXISTS (
                        SELECT 1 FROM public.order_items oi
                        WHERE oi.seller_order_id = v_so.id
                          AND GREATEST(oi.refunded_quantity, oi.returned_quantity) < oi.quantity
                    )
                )
            INTO v_any_item_refunded, v_all_items_refunded;

            SELECT COALESCE(SUM(r.approved_amount), 0) >= GREATEST(1, v_so.total_amount::NUMERIC)
            INTO v_so_full_refund
            FROM public.refunds r
            WHERE r.order_id = p_order_id
              AND r.seller_order_id = v_so.id
              AND r.status = 'succeeded';

            v_target_so_status := NULL;
            IF v_all_items_refunded OR v_so_full_refund OR v_order_full_refund THEN
                v_target_so_status := 'returned';
            ELSIF v_any_item_refunded OR EXISTS (
                SELECT 1 FROM public.refunds r
                WHERE r.order_id = p_order_id
                  AND r.seller_order_id = v_so.id
                  AND r.status = 'succeeded'
            ) THEN
                v_target_so_status := 'partially_returned';
            END IF;

            IF v_target_so_status IS NOT NULL AND v_target_so_status IS DISTINCT FROM v_so.status THEN
                UPDATE public.seller_orders
                SET status = v_target_so_status,
                    returned_at = COALESCE(returned_at, v_now),
                    updated_at = v_now
                WHERE id = v_so.id;

                INSERT INTO public.order_status_history (
                    seller_order_id, previous_status, new_status, changed_by, reason
                ) VALUES (
                    v_so.id, v_so.status, v_target_so_status, p_actor_id, v_reason
                );
            END IF;

            -- Ensure any refund-type return request on this seller package with a succeeded refund is marked completed
            FOR v_ret IN
                SELECT rr.id, rr.status
                FROM public.return_requests rr
                WHERE rr.seller_order_id = v_so.id
                  AND rr.resolution_type = 'refund'
                  AND rr.status NOT IN ('completed', 'rejected', 'cancelled_by_customer', 'disputed')
                  AND (
                      EXISTS (
                          SELECT 1 FROM public.refunds r
                          WHERE r.return_request_id = rr.id
                            AND r.status = 'succeeded'
                      )
                      OR v_order_full_refund
                      OR v_so_full_refund
                  )
                FOR UPDATE OF rr
            LOOP
                UPDATE public.return_requests
                SET status = 'completed',
                    completed_at = COALESCE(completed_at, v_now),
                    updated_at = v_now
                WHERE id = v_ret.id;

                INSERT INTO public.return_events (
                    return_request_id, previous_status, new_status, actor_id, actor_role, notes
                ) VALUES (
                    v_ret.id, v_ret.status, 'completed', p_actor_id, 'system', v_reason
                );
            END LOOP;
        END IF;
    END LOOP;

    -- Re-aggregate parent order status uniformly across all child seller_orders
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE status = 'returned'),
        COUNT(*) FILTER (WHERE status = 'partially_returned'),
        COUNT(*) FILTER (WHERE status = 'delivered'),
        COUNT(*) FILTER (WHERE status = 'shipped'),
        COUNT(*) FILTER (WHERE status IN ('cancelled', 'rejected')),
        COUNT(*) FILTER (WHERE status IN ('processing', 'packed', 'ready_for_pickup')),
        COUNT(*) FILTER (WHERE status IN ('placed', 'accepted')),
        COUNT(*) FILTER (WHERE status = 'pending')
    INTO
        v_total_so,
        v_returned_full_so,
        v_returned_partial_so,
        v_delivered_so,
        v_shipped_so,
        v_cancelled_or_rejected_so,
        v_processing_so,
        v_placed_or_accepted_so,
        v_pending_so
    FROM public.seller_orders
    WHERE order_id = p_order_id;

    IF v_total_so = 0 THEN
        v_new_order_status := CASE
            WHEN v_order_full_refund AND v_order.status = 'delivered' THEN 'returned'
            ELSE v_order.status
        END;
    ELSIF v_cancelled_or_rejected_so = v_total_so THEN
        v_new_order_status := 'cancelled';
    ELSIF v_returned_full_so = v_total_so THEN
        v_new_order_status := 'returned';
    ELSIF (v_returned_full_so + v_cancelled_or_rejected_so) = v_total_so AND v_returned_full_so > 0 THEN
        v_new_order_status := 'partially_returned';
    ELSIF v_returned_full_so > 0 OR v_returned_partial_so > 0 THEN
        v_new_order_status := 'partially_returned';
    ELSIF v_delivered_so = v_total_so THEN
        v_new_order_status := 'delivered';
    ELSIF (v_delivered_so + v_cancelled_or_rejected_so) = v_total_so AND v_delivered_so > 0 THEN
        v_new_order_status := 'partially_delivered';
    ELSIF (v_shipped_so + v_delivered_so) = (v_total_so - v_cancelled_or_rejected_so) AND (v_shipped_so + v_delivered_so) > 0 THEN
        v_new_order_status := CASE WHEN v_delivered_so > 0 THEN 'partially_delivered' ELSE 'shipped' END;
    ELSIF v_shipped_so > 0 OR v_delivered_so > 0 THEN
        v_new_order_status := 'partially_shipped';
    ELSE
        v_new_order_status := v_order.status;
    END IF;

    IF v_new_order_status IS DISTINCT FROM v_order.status THEN
        UPDATE public.orders
        SET status = v_new_order_status,
            updated_at = v_now
        WHERE id = p_order_id;

        INSERT INTO public.order_status_history (
            order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            p_order_id, v_order.status, v_new_order_status, p_actor_id, v_reason
        );
    END IF;

    RETURN COALESCE(v_new_order_status, v_order.status);
END;
$$;

-- 3. UPDATE finalize_refund_atomic SO EVERY SUCCEEDED REFUND RECONCILES ORDER & PACKAGE STATUSES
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
    v_ret RECORD;
    v_ri RECORD;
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
        IF v_final_status = 'succeeded' THEN
            UPDATE public.order_items
            SET refunded_quantity = LEAST(quantity, refunded_quantity + v_ri.quantity),
                returned_quantity = CASE
                    WHEN v_refund.return_request_id IS NOT NULL THEN LEAST(quantity, returned_quantity + v_ri.quantity)
                    ELSE returned_quantity
                END
            WHERE id = v_ri.order_item_id;
        END IF;

        v_refunded_units := v_refunded_units + v_ri.quantity;

        IF v_final_status = 'succeeded' AND p_restock AND v_ri.product_id IS NOT NULL THEN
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
        restock_applied = (v_restocked_units > 0) OR p_restock,
        processed_by = COALESCE(p_actor_id, processed_by),
        processed_at = CASE WHEN v_final_status = 'succeeded' THEN COALESCE(processed_at, v_now) ELSE processed_at END,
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

    -- 5. Update return request & reconcile delivered seller_orders / parent order on settlement
    IF v_final_status = 'succeeded' THEN
        IF v_refund.return_request_id IS NOT NULL THEN
            SELECT * INTO v_ret FROM public.return_requests WHERE id = v_refund.return_request_id FOR UPDATE;
            IF FOUND AND v_ret.status <> 'completed' THEN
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
                    v_refund.return_request_id, v_ret.status, 'completed', p_actor_id, COALESCE(p_actor_role, 'system'),
                    'Refund ' || v_refund.refund_number || ' settled (' || v_refund.approved_amount || ' ' || v_refund.currency || ')'
                );
            END IF;
        END IF;

        v_new_order_status := public.reconcile_order_return_and_refund_status(
            v_order.id,
            p_actor_id,
            'Order status updated after refund ' || v_refund.refund_number || ' settled'
        );
    END IF;

    -- 6. Adjust seller balance & platform commission idempotently on settlement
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

-- 4. UPDATE restock_order_refund_atomic (LEGACY / WEBHOOK FALLBACK) TO RECONCILE RETURNED STATUS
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
    v_new_order_status TEXT;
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

    v_new_order_status := public.reconcile_order_return_and_refund_status(
        p_order_id,
        p_actor_id,
        v_reason
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'orderId', p_order_id,
        'paymentStatus', COALESCE(v_new_payment_status, v_order.payment_status),
        'orderStatus', COALESCE(v_new_order_status, v_order.status),
        'refundedUnits', v_total_refunded_items,
        'restockedUnits', v_total_restocked_units,
        'transactionId', v_tx_id,
        'items', v_items_processed
    );
END;
$$;

-- 5. IDEMPOTENT BACKFILL FOR EXISTING REFUNDED / RETURNED ORDERS
DO $$
DECLARE
    v_row RECORD;
BEGIN
    FOR v_row IN
        SELECT o.id
        FROM public.orders o
        WHERE o.status IN ('delivered', 'partially_delivered', 'partially_returned')
          AND (
              o.payment_status IN ('refunded', 'partially_refunded')
              OR EXISTS (
                  SELECT 1 FROM public.refunds r
                  WHERE r.order_id = o.id AND r.status = 'succeeded'
              )
              OR EXISTS (
                  SELECT 1 FROM public.return_requests rr
                  WHERE rr.order_id = o.id AND rr.status = 'completed' AND rr.resolution_type = 'refund'
              )
          )
    LOOP
        PERFORM public.reconcile_order_return_and_refund_status(
            v_row.id,
            NULL,
            'Backfill reconciliation of returned/refunded order status'
        );
    END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.reconcile_order_return_and_refund_status(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_order_return_and_refund_status(UUID, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_refund_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT, UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_refund_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT, UUID, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.restock_order_refund_atomic(UUID, UUID, JSONB, BOOLEAN, TEXT, BIGINT, TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restock_order_refund_atomic(UUID, UUID, JSONB, BOOLEAN, TEXT, BIGINT, TEXT, UUID, TEXT, TEXT, TEXT) TO service_role;
