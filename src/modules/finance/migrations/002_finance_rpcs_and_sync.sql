-- ============================================================================
-- DEEDA-MART: PHASE 12 - ATOMIC FINANCE, LEDGER & SETTLEMENT RPCS
-- Migration: 002_finance_rpcs_and_sync.sql
--
-- Features:
--   1. Internal helper _append_platform_ledger_entry() with running balance
--   2. Upgrades record_seller_order_sale_atomic() & finalize_refund_atomic() to
--      write immutable platform_ledger_entries & preserve total seller equity
--   3. request_seller_settlement_atomic() (locks available_balance -> locked_settlement_balance)
--   4. review_settlement_request_atomic() (under_review / approved / rejected / cancelled)
--   5. complete_settlement_payout_atomic() & fail_settlement_payout_atomic()
--   6. admin_adjust_seller_balance_atomic() (manual_adjustment / refund_adjustment)
--   7. update_commission_rate_atomic() (global default or shop override + audit log)
--   8. Historical backfill of platform_ledger_entries for existing orders & refunds
--   9. Strict service_role-only EXECUTE grants
-- ============================================================================

-- ============================================================================
-- 1. INTERNAL HELPER: APPEND IMMUTABLE PLATFORM LEDGER ENTRY
-- ============================================================================
CREATE OR REPLACE FUNCTION public._append_platform_ledger_entry(
    p_entry_type TEXT,
    p_direction TEXT,
    p_order_id UUID DEFAULT NULL,
    p_seller_order_id UUID DEFAULT NULL,
    p_shop_id UUID DEFAULT NULL,
    p_seller_id UUID DEFAULT NULL,
    p_refund_id UUID DEFAULT NULL,
    p_settlement_id UUID DEFAULT NULL,
    p_gross_order_amount NUMERIC DEFAULT 0,
    p_commission_rate_bps INTEGER DEFAULT NULL,
    p_amount NUMERIC DEFAULT 0,
    p_earnings_impact NUMERIC DEFAULT 0,
    p_currency CHAR(3) DEFAULT 'INR',
    p_idempotency_key TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_metadata JSONB DEFAULT '{}'::JSONB,
    p_actor_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_existing_id UUID;
    v_settings RECORD;
    v_new_net NUMERIC(14,2);
    v_entry_id UUID;
    v_abs_amt NUMERIC(14,2) := ABS(ROUND(COALESCE(p_amount, 0), 2));
    v_impact NUMERIC(14,2) := ROUND(COALESCE(p_earnings_impact, 0), 2);
BEGIN
    IF p_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_existing_id
        FROM public.platform_ledger_entries
        WHERE idempotency_key = p_idempotency_key;

        IF FOUND THEN
            RETURN v_existing_id;
        END IF;
    END IF;

    INSERT INTO public.platform_finance_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
    SELECT * INTO v_settings FROM public.platform_finance_settings WHERE id = 1 FOR UPDATE;

    UPDATE public.platform_finance_settings
    SET total_commission_earned = CASE
            WHEN p_entry_type = 'commission_earned' THEN total_commission_earned + v_abs_amt
            ELSE total_commission_earned
        END,
        total_commission_reversed = CASE
            WHEN p_entry_type = 'commission_reversed' THEN total_commission_reversed + v_abs_amt
            ELSE total_commission_reversed
        END,
        total_subsidies_borne = CASE
            WHEN p_entry_type = 'subsidy_expense' THEN total_subsidies_borne + v_abs_amt
            WHEN p_entry_type = 'subsidy_reversed' THEN GREATEST(0, total_subsidies_borne - v_abs_amt)
            ELSE total_subsidies_borne
        END,
        total_adjustments = CASE
            WHEN p_entry_type IN ('manual_adjustment', 'refund_adjustment') THEN total_adjustments + v_impact
            ELSE total_adjustments
        END,
        total_payouts_settled = CASE
            WHEN p_entry_type = 'seller_payout_settled' THEN total_payouts_settled + v_abs_amt
            ELSE total_payouts_settled
        END,
        net_platform_earnings = net_platform_earnings + v_impact,
        updated_at = NOW()
    WHERE id = 1
    RETURNING net_platform_earnings INTO v_new_net;

    INSERT INTO public.platform_ledger_entries (
        entry_type, direction, order_id, seller_order_id, shop_id, seller_id,
        refund_id, settlement_id, gross_order_amount, commission_rate_bps,
        amount, earnings_impact, net_earnings_after, currency,
        idempotency_key, notes, metadata, created_by
    ) VALUES (
        p_entry_type, p_direction, p_order_id, p_seller_order_id, p_shop_id, p_seller_id,
        p_refund_id, p_settlement_id, ROUND(COALESCE(p_gross_order_amount, 0), 2), p_commission_rate_bps,
        ROUND(COALESCE(p_amount, 0), 2), v_impact, v_new_net, COALESCE(p_currency, 'INR'),
        p_idempotency_key, p_notes, COALESCE(p_metadata, '{}'::JSONB), p_actor_id
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_entry_id;

    IF v_entry_id IS NULL AND p_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_entry_id
        FROM public.platform_ledger_entries
        WHERE idempotency_key = p_idempotency_key;
    END IF;

    RETURN v_entry_id;
END;
$$;

-- ============================================================================
-- 2. UPGRADE record_seller_order_sale_atomic (SYNC SELLER + PLATFORM LEDGER)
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
    v_settings RECORD;
    v_comm_bps INTEGER;
    v_gross_for_seller NUMERIC(14,2);
    v_comm_amt NUMERIC(14,2);
    v_net_amt NUMERIC(14,2);
    v_refunded_net NUMERIC(14,2) := 0;
    v_release_amt NUMERIC(14,2) := 0;
    v_is_delivered_or_settled BOOLEAN := FALSE;
    v_bal RECORD;
    v_new_total_bal NUMERIC(14,2);
    v_credit_key TEXT;
    v_release_key TEXT;
    v_subsidy NUMERIC(14,2) := 0;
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
    SELECT * INTO v_settings FROM public.platform_finance_settings WHERE id = 1;

    INSERT INTO public.seller_balances (shop_id, seller_id, currency)
    VALUES (v_so.shop_id, v_so.seller_id, COALESCE(v_so.currency, 'INR'))
    ON CONFLICT (shop_id) DO NOTHING;

    SELECT * INTO v_bal
    FROM public.seller_balances
    WHERE shop_id = v_so.shop_id
    FOR UPDATE;

    v_is_delivered_or_settled :=
        p_mark_available
        OR v_so.status IN ('delivered', 'returned', 'partially_returned')
        OR v_so.delivered_at IS NOT NULL;

    v_credit_key := 'sale:order_credit:' || v_so.id::TEXT;
    v_release_key := 'sale:release_available:' || v_so.id::TEXT;

    v_subsidy := COALESCE(v_so.platform_coupon_subsidy, 0)::NUMERIC(14,2)
        + COALESCE(v_so.platform_promo_subsidy, 0)::NUMERIC(14,2)
        + COALESCE(v_so.platform_loyalty_subsidy, 0)::NUMERIC(14,2);

    IF NOT EXISTS (
        SELECT 1 FROM public.seller_ledger_entries
        WHERE seller_order_id = v_so.id
          AND entry_type = 'order_credit'
    ) THEN
        v_gross_for_seller := v_so.total_amount::NUMERIC + v_subsidy;
        v_comm_bps := COALESCE(v_so.commission_rate_bps, v_shop.commission_rate_bps, v_settings.default_commission_rate_bps, 1000);
        v_comm_amt := ROUND((v_gross_for_seller * v_comm_bps) / 10000.0, 2);
        v_net_amt := ROUND(v_gross_for_seller - v_comm_amt, 2);

        UPDATE public.seller_orders
        SET commission_rate_bps = v_comm_bps,
            commission_amount = v_comm_amt,
            net_seller_amount = v_net_amt
        WHERE id = v_so.id;

        UPDATE public.seller_balances
        SET available_balance = CASE WHEN v_is_delivered_or_settled THEN available_balance + v_net_amt ELSE available_balance END,
            pending_balance = CASE WHEN NOT v_is_delivered_or_settled THEN pending_balance + v_net_amt ELSE pending_balance END,
            total_gross_sales = total_gross_sales + v_gross_for_seller,
            total_commission_charged = total_commission_charged + v_comm_amt,
            updated_at = NOW()
        WHERE shop_id = v_so.shop_id
        RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_new_total_bal;

        INSERT INTO public.seller_ledger_entries (
            shop_id, seller_id, order_id, seller_order_id, entry_type,
            gross_amount, commission_amount, net_amount, balance_after,
            currency, idempotency_key, notes, created_by
        ) VALUES (
            v_so.shop_id, v_so.seller_id, v_so.order_id, v_so.id, 'order_credit',
            v_gross_for_seller, v_comm_amt, v_net_amt, v_new_total_bal,
            COALESCE(v_so.currency, 'INR'), v_credit_key,
            'Seller order sale credit (commission ' || v_comm_bps || ' bps' ||
            CASE WHEN v_subsidy > 0 THEN '; incl. INR ' || v_subsidy || ' platform promo/coupon/loyalty subsidy' ELSE '' END || ')',
            p_actor_id
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        IF v_is_delivered_or_settled THEN
            INSERT INTO public.seller_ledger_entries (
                shop_id, seller_id, order_id, seller_order_id, entry_type,
                gross_amount, commission_amount, net_amount, balance_after,
                currency, idempotency_key, notes, created_by
            ) VALUES (
                v_so.shop_id, v_so.seller_id, v_so.order_id, v_so.id, 'dispute_release',
                0, 0, 0, v_new_total_bal,
                COALESCE(v_so.currency, 'INR'), v_release_key,
                'Order delivered and settled to available balance', p_actor_id
            )
            ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;

        -- Record Deeda-Mart commission earned & platform subsidy expense
        IF v_comm_amt > 0 THEN
            PERFORM public._append_platform_ledger_entry(
                'commission_earned', 'credit',
                v_so.order_id, v_so.id, v_so.shop_id, v_so.seller_id, NULL, NULL,
                v_gross_for_seller, v_comm_bps, v_comm_amt, v_comm_amt,
                COALESCE(v_so.currency, 'INR'),
                'plat:comm:' || v_so.id::TEXT,
                'Commission earned (' || v_comm_bps || ' bps) on ' || v_so.seller_order_number,
                jsonb_build_object('sellerOrderNumber', v_so.seller_order_number, 'shopName', v_so.shop_name_snapshot),
                p_actor_id
            );
        END IF;

        IF v_subsidy > 0 THEN
            PERFORM public._append_platform_ledger_entry(
                'subsidy_expense', 'debit',
                v_so.order_id, v_so.id, v_so.shop_id, v_so.seller_id, NULL, NULL,
                v_gross_for_seller, v_comm_bps, -v_subsidy, -v_subsidy,
                COALESCE(v_so.currency, 'INR'),
                'plat:subsidy:' || v_so.id::TEXT,
                'Platform-funded coupon/promo/loyalty subsidy on ' || v_so.seller_order_number,
                jsonb_build_object(
                    'couponSubsidy', COALESCE(v_so.platform_coupon_subsidy, 0),
                    'promoSubsidy', COALESCE(v_so.platform_promo_subsidy, 0),
                    'loyaltySubsidy', COALESCE(v_so.platform_loyalty_subsidy, 0)
                ),
                p_actor_id
            );
        END IF;
    ELSIF v_is_delivered_or_settled AND NOT EXISTS (
        SELECT 1 FROM public.seller_ledger_entries
        WHERE idempotency_key = v_release_key
    ) THEN
        v_net_amt := COALESCE(v_so.net_seller_amount, 0);

        SELECT COALESCE(SUM(ABS(sle.net_amount)), 0)
        INTO v_refunded_net
        FROM public.seller_ledger_entries sle
        WHERE sle.seller_order_id = v_so.id
          AND sle.entry_type = 'refund_debit';

        v_release_amt := LEAST(
            GREATEST(0, v_bal.pending_balance),
            GREATEST(0, v_net_amt - v_refunded_net)
        );

        IF v_release_amt > 0 THEN
            UPDATE public.seller_balances
            SET pending_balance = pending_balance - v_release_amt,
                available_balance = available_balance + v_release_amt,
                updated_at = NOW()
            WHERE shop_id = v_so.shop_id
            RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_new_total_bal;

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
        'pendingBalance', v_bal.pending_balance,
        'lockedSettlementBalance', v_bal.locked_settlement_balance
    );
END;
$$;

-- ============================================================================
-- 3. UPGRADE finalize_refund_atomic (SYNC SELLER + PLATFORM COMMISSION REVERSAL)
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
                RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_bal_after;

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

                    PERFORM public._append_platform_ledger_entry(
                        'commission_reversed', 'debit',
                        v_refund.order_id, v_refund.seller_order_id, v_refund.shop_id, v_refund.seller_id, v_refund.id, NULL,
                        v_refund.approved_amount, NULL, -v_comm_rev, -v_comm_rev,
                        v_refund.currency,
                        'plat:comm_rev:' || v_refund.id::TEXT,
                        'Commission reversed for refund ' || v_refund.refund_number,
                        jsonb_build_object('refundNumber', v_refund.refund_number),
                        p_actor_id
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
                    RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_bal_after;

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

                        PERFORM public._append_platform_ledger_entry(
                            'commission_reversed', 'debit',
                            v_refund.order_id, v_so.id, v_so.shop_id, v_so.seller_id, v_refund.id, NULL,
                            v_so_share, COALESCE(v_so.commission_rate_bps, v_so.shop_bps, 1000), -v_so_comm_rev, -v_so_comm_rev,
                            v_refund.currency,
                            'plat:comm_rev:' || v_refund.id::TEXT || ':' || v_so.id::TEXT,
                            'Commission reversed for full-order refund ' || v_refund.refund_number,
                            jsonb_build_object('refundNumber', v_refund.refund_number, 'sellerOrderNumber', v_so.seller_order_number),
                            p_actor_id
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
-- 4. REQUEST SELLER SETTLEMENT ATOMIC (LOCKS AVAILABLE BALANCE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.request_seller_settlement_atomic(
    p_shop_id UUID,
    p_seller_id UUID,
    p_actor_role TEXT DEFAULT 'shopkeeper',
    p_payout_account_id UUID DEFAULT NULL,
    p_requested_amount NUMERIC DEFAULT NULL,
    p_seller_notes TEXT DEFAULT NULL,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_shop RECORD;
    v_settings RECORD;
    v_bal RECORD;
    v_acct RECORD;
    v_existing RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_idem_key TEXT;
    v_req_amt NUMERIC(14,2);
    v_stl_id UUID;
    v_stl_number TEXT;
    v_method TEXT;
    v_dest_snapshot JSONB;
    v_total_equity NUMERIC(14,2);
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_shop FROM public.shops WHERE id = p_shop_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'SHOP_NOT_FOUND: Shop % does not exist.', p_shop_id;
    END IF;

    IF p_actor_role <> 'admin' AND v_shop.owner_id <> p_seller_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You do not own this shop.';
    END IF;

    v_idem_key := COALESCE(NULLIF(TRIM(p_idempotency_key), ''), 'stl:' || p_shop_id::TEXT || ':' || gen_random_uuid()::TEXT);

    SELECT * INTO v_existing
    FROM public.settlement_requests
    WHERE shop_id = p_shop_id AND idempotency_key = v_idem_key;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'settlementId', v_existing.id,
            'settlementNumber', v_existing.settlement_number,
            'status', v_existing.status,
            'requestedAmount', v_existing.requested_amount
        );
    END IF;

    INSERT INTO public.platform_finance_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
    SELECT * INTO v_settings FROM public.platform_finance_settings WHERE id = 1;

    INSERT INTO public.seller_balances (shop_id, seller_id, currency)
    VALUES (p_shop_id, v_shop.owner_id, COALESCE(v_settings.currency, 'INR'))
    ON CONFLICT (shop_id) DO NOTHING;

    SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = p_shop_id FOR UPDATE;

    v_req_amt := ROUND(COALESCE(p_requested_amount, v_bal.available_balance), 2);

    IF v_req_amt <= 0 THEN
        RAISE EXCEPTION 'INVALID_SETTLEMENT_AMOUNT: Settlement amount must be greater than zero.';
    END IF;

    IF v_bal.available_balance <= 0 OR v_req_amt > v_bal.available_balance THEN
        RAISE EXCEPTION 'INSUFFICIENT_AVAILABLE_BALANCE: Requested amount % exceeds available balance %.', v_req_amt, v_bal.available_balance;
    END IF;

    IF v_req_amt < v_settings.min_settlement_amount THEN
        RAISE EXCEPTION 'BELOW_MIN_SETTLEMENT: Minimum settlement amount is INR %.', v_settings.min_settlement_amount;
    END IF;

    IF v_req_amt > v_settings.max_settlement_amount THEN
        RAISE EXCEPTION 'INVALID_SETTLEMENT_AMOUNT: Maximum single settlement amount is INR %.', v_settings.max_settlement_amount;
    END IF;

    IF p_payout_account_id IS NOT NULL THEN
        SELECT * INTO v_acct
        FROM public.seller_payout_accounts
        WHERE id = p_payout_account_id AND shop_id = p_shop_id;
    ELSE
        SELECT * INTO v_acct
        FROM public.seller_payout_accounts
        WHERE shop_id = p_shop_id AND is_primary = TRUE
        LIMIT 1;
    END IF;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYOUT_ACCOUNT_NOT_FOUND: Please add a payout Bank or UPI account before requesting settlement.';
    END IF;

    IF v_acct.verification_status = 'rejected' THEN
        RAISE EXCEPTION 'PAYOUT_ACCOUNT_INACTIVE: Selected payout account was rejected. Please update or choose another account.';
    END IF;

    v_method := CASE WHEN v_acct.account_type = 'upi' THEN 'upi' ELSE 'bank_transfer' END;
    v_dest_snapshot := jsonb_build_object(
        'accountId', v_acct.id,
        'accountType', v_acct.account_type,
        'accountHolderName', v_acct.account_holder_name,
        'bankName', v_acct.bank_name,
        'accountNumberMasked', CASE
            WHEN v_acct.account_number IS NOT NULL AND LENGTH(v_acct.account_number) > 4
                THEN REPEAT('*', LENGTH(v_acct.account_number) - 4) || RIGHT(v_acct.account_number, 4)
            ELSE v_acct.account_number
        END,
        'ifscCode', v_acct.ifsc_code,
        'upiId', v_acct.upi_id,
        'verificationStatus', v_acct.verification_status
    );

    v_stl_number := 'STL-' || TO_CHAR(v_now, 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    UPDATE public.seller_balances
    SET available_balance = available_balance - v_req_amt,
        locked_settlement_balance = locked_settlement_balance + v_req_amt,
        updated_at = v_now
    WHERE shop_id = p_shop_id
    RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_total_equity;

    INSERT INTO public.settlement_requests (
        settlement_number, shop_id, seller_id, payout_account_id, payout_destination_snapshot,
        payout_method, requested_amount, net_payout_amount, currency, status,
        seller_notes, idempotency_key, requested_by
    ) VALUES (
        v_stl_number, p_shop_id, v_shop.owner_id, v_acct.id, v_dest_snapshot,
        v_method, v_req_amt, v_req_amt, COALESCE(v_bal.currency, 'INR'), 'requested',
        NULLIF(TRIM(p_seller_notes), ''), v_idem_key, p_seller_id
    ) RETURNING id INTO v_stl_id;

    INSERT INTO public.seller_ledger_entries (
        shop_id, seller_id, settlement_id, entry_type,
        gross_amount, commission_amount, net_amount, balance_after,
        currency, idempotency_key, notes, metadata, created_by
    ) VALUES (
        p_shop_id, v_shop.owner_id, v_stl_id, 'settlement_hold',
        v_req_amt, 0, 0, v_total_equity,
        COALESCE(v_bal.currency, 'INR'), 'stl:hold:' || v_stl_id::TEXT,
        'Funds locked for settlement request ' || v_stl_number,
        jsonb_build_object('settlementNumber', v_stl_number, 'heldAmount', v_req_amt),
        p_seller_id
    );

    INSERT INTO public.settlement_audit_logs (
        settlement_id, action, previous_status, new_status, amount, actor_id, actor_role, notes
    ) VALUES (
        v_stl_id, 'requested', NULL, 'requested', v_req_amt, p_seller_id, COALESCE(p_actor_role, 'shopkeeper'),
        COALESCE(NULLIF(TRIM(p_seller_notes), ''), 'Settlement payout requested by seller')
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'settlementId', v_stl_id,
        'settlementNumber', v_stl_number,
        'shopId', p_shop_id,
        'shopName', v_shop.name,
        'sellerId', v_shop.owner_id,
        'status', 'requested',
        'requestedAmount', v_req_amt,
        'currency', COALESCE(v_bal.currency, 'INR')
    );
END;
$$;

-- ============================================================================
-- 5. REVIEW SETTLEMENT REQUEST ATOMIC (UNDER_REVIEW / APPROVED / REJECTED / CANCELLED)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.review_settlement_request_atomic(
    p_settlement_id UUID,
    p_actor_id UUID,
    p_actor_role TEXT,
    p_decision TEXT,
    p_approved_amount NUMERIC DEFAULT NULL,
    p_admin_notes TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_stl RECORD;
    v_bal RECORD;
    v_shop RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_new_status TEXT;
    v_approved_amt NUMERIC(14,2);
    v_diff NUMERIC(14,2) := 0;
    v_total_equity NUMERIC(14,2);
    v_notes TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT * INTO v_stl FROM public.settlement_requests WHERE id = p_settlement_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND: Settlement request % not found.', p_settlement_id;
    END IF;

    SELECT * INTO v_shop FROM public.shops WHERE id = v_stl.shop_id;
    SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = v_stl.shop_id FOR UPDATE;

    IF p_decision = 'cancelled' THEN
        IF p_actor_role <> 'admin' AND v_stl.seller_id <> p_actor_id THEN
            RAISE EXCEPTION 'FORBIDDEN: Only the seller or admin can cancel this settlement request.';
        END IF;
        IF v_stl.status <> 'requested' THEN
            RAISE EXCEPTION 'INVALID_SETTLEMENT_TRANSITION: Settlement in status % can no longer be cancelled.', v_stl.status;
        END IF;

        v_new_status := 'cancelled';
        v_notes := COALESCE(NULLIF(TRIM(p_reason), ''), 'Settlement request cancelled by seller');

        UPDATE public.seller_balances
        SET locked_settlement_balance = GREATEST(0, locked_settlement_balance - v_stl.requested_amount),
            available_balance = available_balance + v_stl.requested_amount,
            updated_at = v_now
        WHERE shop_id = v_stl.shop_id
        RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_total_equity;

        INSERT INTO public.seller_ledger_entries (
            shop_id, seller_id, settlement_id, entry_type,
            gross_amount, commission_amount, net_amount, balance_after,
            currency, idempotency_key, notes, created_by
        ) VALUES (
            v_stl.shop_id, v_stl.seller_id, v_stl.id, 'settlement_release',
            v_stl.requested_amount, 0, 0, v_total_equity,
            v_stl.currency, 'stl:release:' || v_stl.id::TEXT,
            v_notes, p_actor_id
        ) ON CONFLICT (idempotency_key) DO NOTHING;

    ELSE
        IF p_actor_role <> 'admin' THEN
            RAISE EXCEPTION 'FORBIDDEN: Only administrators can review or approve settlements.';
        END IF;

        IF p_decision = 'under_review' THEN
            IF v_stl.status <> 'requested' THEN
                RAISE EXCEPTION 'INVALID_SETTLEMENT_TRANSITION: Cannot move settlement from % to under_review.', v_stl.status;
            END IF;
            v_new_status := 'under_review';
            v_notes := COALESCE(NULLIF(TRIM(p_admin_notes), ''), 'Settlement marked under review');
        ELSIF p_decision = 'approved' THEN
            IF v_stl.status NOT IN ('requested', 'under_review') THEN
                RAISE EXCEPTION 'INVALID_SETTLEMENT_TRANSITION: Cannot approve settlement from status %.', v_stl.status;
            END IF;
            v_approved_amt := ROUND(COALESCE(p_approved_amount, v_stl.requested_amount), 2);
            IF v_approved_amt <= 0 OR v_approved_amt > v_stl.requested_amount THEN
                RAISE EXCEPTION 'INVALID_SETTLEMENT_AMOUNT: Approved amount % must be between 0 and requested amount %.', v_approved_amt, v_stl.requested_amount;
            END IF;

            v_diff := ROUND(v_stl.requested_amount - v_approved_amt, 2);
            IF v_diff > 0 THEN
                UPDATE public.seller_balances
                SET locked_settlement_balance = GREATEST(0, locked_settlement_balance - v_diff),
                    available_balance = available_balance + v_diff,
                    updated_at = v_now
                WHERE shop_id = v_stl.shop_id
                RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_total_equity;

                INSERT INTO public.seller_ledger_entries (
                    shop_id, seller_id, settlement_id, entry_type,
                    gross_amount, commission_amount, net_amount, balance_after,
                    currency, idempotency_key, notes, created_by
                ) VALUES (
                    v_stl.shop_id, v_stl.seller_id, v_stl.id, 'settlement_release',
                    v_diff, 0, 0, v_total_equity,
                    v_stl.currency, 'stl:partial_release:' || v_stl.id::TEXT,
                    'Unapproved difference released back to available balance on partial approval', p_actor_id
                ) ON CONFLICT (idempotency_key) DO NOTHING;
            END IF;

            v_new_status := 'approved';
            v_notes := COALESCE(NULLIF(TRIM(p_admin_notes), ''), 'Settlement approved for payout (' || v_approved_amt || ' ' || v_stl.currency || ')');
        ELSIF p_decision = 'rejected' THEN
            IF NULLIF(TRIM(p_reason), '') IS NULL THEN
                RAISE EXCEPTION 'REASON_REQUIRED: Rejection reason is mandatory.';
            END IF;
            IF v_stl.status NOT IN ('requested', 'under_review', 'approved') THEN
                RAISE EXCEPTION 'INVALID_SETTLEMENT_TRANSITION: Cannot reject settlement in status %.', v_stl.status;
            END IF;

            v_diff := COALESCE(v_stl.approved_amount, v_stl.requested_amount);
            UPDATE public.seller_balances
            SET locked_settlement_balance = GREATEST(0, locked_settlement_balance - v_diff),
                available_balance = available_balance + v_diff,
                updated_at = v_now
            WHERE shop_id = v_stl.shop_id
            RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_total_equity;

            INSERT INTO public.seller_ledger_entries (
                shop_id, seller_id, settlement_id, entry_type,
                gross_amount, commission_amount, net_amount, balance_after,
                currency, idempotency_key, notes, created_by
            ) VALUES (
                v_stl.shop_id, v_stl.seller_id, v_stl.id, 'settlement_release',
                v_diff, 0, 0, v_total_equity,
                v_stl.currency, 'stl:release:' || v_stl.id::TEXT,
                'Settlement rejected: ' || TRIM(p_reason), p_actor_id
            ) ON CONFLICT (idempotency_key) DO NOTHING;

            v_new_status := 'rejected';
            v_notes := TRIM(p_reason);
        ELSE
            RAISE EXCEPTION 'INVALID_DECISION: Unsupported settlement review decision %.', p_decision;
        END IF;
    END IF;

    UPDATE public.settlement_requests
    SET status = v_new_status,
        approved_amount = CASE WHEN v_new_status = 'approved' THEN v_approved_amt ELSE approved_amount END,
        net_payout_amount = CASE WHEN v_new_status = 'approved' THEN GREATEST(0, v_approved_amt - payout_fee_amount) ELSE net_payout_amount END,
        admin_notes = COALESCE(NULLIF(TRIM(p_admin_notes), ''), admin_notes),
        rejection_reason = CASE WHEN v_new_status = 'rejected' THEN TRIM(p_reason) ELSE rejection_reason END,
        reviewed_by = CASE WHEN p_actor_role = 'admin' THEN p_actor_id ELSE reviewed_by END,
        reviewed_at = CASE WHEN p_actor_role = 'admin' THEN COALESCE(reviewed_at, v_now) ELSE reviewed_at END,
        approved_by = CASE WHEN v_new_status = 'approved' THEN p_actor_id ELSE approved_by END,
        approved_at = CASE WHEN v_new_status = 'approved' THEN v_now ELSE approved_at END,
        updated_at = v_now
    WHERE id = p_settlement_id;

    INSERT INTO public.settlement_audit_logs (
        settlement_id, action, previous_status, new_status,
        amount, actor_id, actor_role, notes
    ) VALUES (
        p_settlement_id, v_new_status, v_stl.status, v_new_status,
        COALESCE(v_approved_amt, v_stl.requested_amount),
        p_actor_id, COALESCE(p_actor_role, 'admin'), v_notes
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'settlementId', v_stl.id,
        'settlementNumber', v_stl.settlement_number,
        'shopId', v_stl.shop_id,
        'shopName', v_shop.name,
        'sellerId', v_stl.seller_id,
        'previousStatus', v_stl.status,
        'status', v_new_status,
        'approvedAmount', COALESCE(v_approved_amt, v_stl.approved_amount, v_stl.requested_amount),
        'currency', v_stl.currency
    );
END;
$$;

-- ============================================================================
-- 6. COMPLETE SETTLEMENT PAYOUT ATOMIC (EXECUTES PAYOUT + DUAL LEDGER DEBIT)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.complete_settlement_payout_atomic(
    p_settlement_id UUID,
    p_admin_id UUID,
    p_payout_method TEXT DEFAULT NULL,
    p_payout_reference TEXT DEFAULT NULL,
    p_gateway TEXT DEFAULT 'manual',
    p_payout_fee_amount NUMERIC DEFAULT 0,
    p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_stl RECORD;
    v_shop RECORD;
    v_bal RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_payout_amt NUMERIC(14,2);
    v_fee_amt NUMERIC(14,2) := ROUND(GREATEST(0, COALESCE(p_payout_fee_amount, 0)), 2);
    v_net_payout NUMERIC(14,2);
    v_total_equity NUMERIC(14,2);
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF NULLIF(TRIM(p_payout_reference), '') IS NULL THEN
        RAISE EXCEPTION 'PAYOUT_REFERENCE_REQUIRED: Payout UTR / bank reference is required.';
    END IF;

    SELECT * INTO v_stl FROM public.settlement_requests WHERE id = p_settlement_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND: Settlement request % not found.', p_settlement_id;
    END IF;

    SELECT * INTO v_shop FROM public.shops WHERE id = v_stl.shop_id;

    IF v_stl.status = 'completed' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'settlementId', v_stl.id,
            'settlementNumber', v_stl.settlement_number,
            'shopId', v_stl.shop_id,
            'shopName', v_shop.name,
            'sellerId', v_stl.seller_id,
            'status', 'completed',
            'amount', v_stl.net_payout_amount,
            'currency', v_stl.currency,
            'referenceNumber', v_stl.payout_reference,
            'settledAt', v_stl.settled_at
        );
    END IF;

    IF v_stl.status NOT IN ('approved', 'processing', 'failed') THEN
        RAISE EXCEPTION 'INVALID_SETTLEMENT_TRANSITION: Settlement in status % must be approved before payout completion.', v_stl.status;
    END IF;

    v_payout_amt := COALESCE(v_stl.approved_amount, v_stl.requested_amount);
    v_net_payout := GREATEST(0, ROUND(v_payout_amt - v_fee_amt, 2));

    SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = v_stl.shop_id FOR UPDATE;

    UPDATE public.seller_balances
    SET locked_settlement_balance = GREATEST(0, locked_settlement_balance - v_payout_amt),
        total_settled = total_settled + v_payout_amt,
        last_settled_at = v_now,
        updated_at = v_now
    WHERE shop_id = v_stl.shop_id
    RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_total_equity;

    UPDATE public.settlement_requests
    SET status = 'completed',
        approved_amount = v_payout_amt,
        payout_fee_amount = v_fee_amt,
        net_payout_amount = v_net_payout,
        payout_method = COALESCE(NULLIF(TRIM(p_payout_method), ''), payout_method),
        gateway = COALESCE(NULLIF(TRIM(p_gateway), ''), 'manual'),
        payout_reference = TRIM(p_payout_reference),
        admin_notes = COALESCE(NULLIF(TRIM(p_admin_notes), ''), admin_notes),
        settled_by = p_admin_id,
        settled_at = v_now,
        updated_at = v_now
    WHERE id = p_settlement_id;

    INSERT INTO public.seller_ledger_entries (
        shop_id, seller_id, settlement_id, entry_type,
        gross_amount, commission_amount, net_amount, balance_after,
        currency, idempotency_key, notes, metadata, created_by
    ) VALUES (
        v_stl.shop_id, v_stl.seller_id, v_stl.id, 'payout_debit',
        -v_payout_amt, 0, -v_payout_amt, v_total_equity,
        v_stl.currency, 'stl:payout:' || v_stl.id::TEXT,
        'Settlement paid out (' || TRIM(p_payout_reference) || ')',
        jsonb_build_object(
            'settlementNumber', v_stl.settlement_number,
            'payoutReference', TRIM(p_payout_reference),
            'payoutMethod', COALESCE(NULLIF(TRIM(p_payout_method), ''), v_stl.payout_method),
            'payoutFee', v_fee_amt,
            'netPayout', v_net_payout
        ),
        p_admin_id
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    PERFORM public._append_platform_ledger_entry(
        'seller_payout_settled', 'debit',
        NULL, NULL, v_stl.shop_id, v_stl.seller_id, NULL, v_stl.id,
        v_payout_amt, NULL, -v_payout_amt, 0,
        v_stl.currency,
        'plat:payout:' || v_stl.id::TEXT,
        'Seller payout settled for ' || v_stl.settlement_number || ' (Ref: ' || TRIM(p_payout_reference) || ')',
        jsonb_build_object('settlementNumber', v_stl.settlement_number, 'payoutReference', TRIM(p_payout_reference)),
        p_admin_id
    );

    INSERT INTO public.settlement_audit_logs (
        settlement_id, action, previous_status, new_status,
        amount, actor_id, actor_role, notes, metadata
    ) VALUES (
        p_settlement_id, 'completed', v_stl.status, 'completed',
        v_payout_amt, p_admin_id, 'admin',
        COALESCE(NULLIF(TRIM(p_admin_notes), ''), 'Payout completed with reference ' || TRIM(p_payout_reference)),
        jsonb_build_object('payoutReference', TRIM(p_payout_reference), 'gateway', COALESCE(NULLIF(TRIM(p_gateway), ''), 'manual'))
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'settlementId', v_stl.id,
        'settlementNumber', v_stl.settlement_number,
        'shopId', v_stl.shop_id,
        'shopName', v_shop.name,
        'sellerId', v_stl.seller_id,
        'status', 'completed',
        'amount', v_payout_amt,
        'netPayoutAmount', v_net_payout,
        'currency', v_stl.currency,
        'referenceNumber', TRIM(p_payout_reference),
        'settledAt', v_now
    );
END;
$$;

-- ============================================================================
-- 7. FAIL SETTLEMENT PAYOUT ATOMIC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fail_settlement_payout_atomic(
    p_settlement_id UUID,
    p_admin_id UUID,
    p_failure_reason TEXT,
    p_release_funds BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_stl RECORD;
    v_shop RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_amt NUMERIC(14,2);
    v_total_equity NUMERIC(14,2);
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF NULLIF(TRIM(p_failure_reason), '') IS NULL THEN
        RAISE EXCEPTION 'REASON_REQUIRED: Failure reason is mandatory.';
    END IF;

    SELECT * INTO v_stl FROM public.settlement_requests WHERE id = p_settlement_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND: Settlement request % not found.', p_settlement_id;
    END IF;

    IF v_stl.status NOT IN ('approved', 'processing') THEN
        RAISE EXCEPTION 'INVALID_SETTLEMENT_TRANSITION: Cannot mark settlement in status % as failed.', v_stl.status;
    END IF;

    SELECT * INTO v_shop FROM public.shops WHERE id = v_stl.shop_id;
    v_amt := COALESCE(v_stl.approved_amount, v_stl.requested_amount);

    IF p_release_funds THEN
        PERFORM 1 FROM public.seller_balances WHERE shop_id = v_stl.shop_id FOR UPDATE;
        UPDATE public.seller_balances
        SET locked_settlement_balance = GREATEST(0, locked_settlement_balance - v_amt),
            available_balance = available_balance + v_amt,
            updated_at = v_now
        WHERE shop_id = v_stl.shop_id
        RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_total_equity;

        INSERT INTO public.seller_ledger_entries (
            shop_id, seller_id, settlement_id, entry_type,
            gross_amount, commission_amount, net_amount, balance_after,
            currency, idempotency_key, notes, created_by
        ) VALUES (
            v_stl.shop_id, v_stl.seller_id, v_stl.id, 'settlement_release',
            v_amt, 0, 0, v_total_equity,
            v_stl.currency, 'stl:fail_release:' || v_stl.id::TEXT,
            'Locked payout released back to available after payout failure: ' || TRIM(p_failure_reason), p_admin_id
        ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    UPDATE public.settlement_requests
    SET status = 'failed',
        failure_reason = TRIM(p_failure_reason),
        updated_at = v_now
    WHERE id = p_settlement_id;

    INSERT INTO public.settlement_audit_logs (
        settlement_id, action, previous_status, new_status,
        amount, actor_id, actor_role, notes
    ) VALUES (
        p_settlement_id, 'failed', v_stl.status, 'failed',
        v_amt, p_admin_id, 'admin', TRIM(p_failure_reason)
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'settlementId', v_stl.id,
        'settlementNumber', v_stl.settlement_number,
        'shopId', v_stl.shop_id,
        'shopName', v_shop.name,
        'sellerId', v_stl.seller_id,
        'status', 'failed',
        'releasedToAvailable', p_release_funds
    );
END;
$$;

-- ============================================================================
-- 8. ADMIN MANUAL / REFUND ADJUSTMENT ATOMIC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_adjust_seller_balance_atomic(
    p_shop_id UUID,
    p_admin_id UUID,
    p_entry_type TEXT,
    p_amount NUMERIC,
    p_bucket TEXT DEFAULT 'available',
    p_reason TEXT DEFAULT '',
    p_order_id UUID DEFAULT NULL,
    p_refund_id UUID DEFAULT NULL,
    p_affects_platform_earnings BOOLEAN DEFAULT FALSE,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_shop RECORD;
    v_bal RECORD;
    v_amt NUMERIC(14,2) := ROUND(COALESCE(p_amount, 0), 2);
    v_idem_key TEXT;
    v_existing RECORD;
    v_total_equity NUMERIC(14,2);
    v_entry_id UUID;
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF p_entry_type NOT IN ('manual_adjustment', 'refund_adjustment') THEN
        RAISE EXCEPTION 'INVALID_DECISION: entry_type must be manual_adjustment or refund_adjustment.';
    END IF;
    IF v_amt = 0 THEN
        RAISE EXCEPTION 'INVALID_SETTLEMENT_AMOUNT: Adjustment amount cannot be zero.';
    END IF;
    IF NULLIF(TRIM(p_reason), '') IS NULL THEN
        RAISE EXCEPTION 'REASON_REQUIRED: Adjustment reason is mandatory.';
    END IF;

    SELECT * INTO v_shop FROM public.shops WHERE id = p_shop_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'SHOP_NOT_FOUND: Shop % not found.', p_shop_id;
    END IF;

    v_idem_key := COALESCE(NULLIF(TRIM(p_idempotency_key), ''), 'adj:' || p_shop_id::TEXT || ':' || gen_random_uuid()::TEXT);
    SELECT * INTO v_existing FROM public.seller_ledger_entries WHERE idempotency_key = v_idem_key;
    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'entryId', v_existing.id
        );
    END IF;

    INSERT INTO public.seller_balances (shop_id, seller_id, currency)
    VALUES (p_shop_id, v_shop.owner_id, 'INR')
    ON CONFLICT (shop_id) DO NOTHING;

    SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = p_shop_id FOR UPDATE;

    UPDATE public.seller_balances
    SET available_balance = CASE WHEN p_bucket = 'available' THEN available_balance + v_amt ELSE available_balance END,
        pending_balance = CASE WHEN p_bucket = 'pending' THEN pending_balance + v_amt ELSE pending_balance END,
        total_refunded = CASE WHEN p_entry_type = 'refund_adjustment' AND v_amt < 0 THEN total_refunded + ABS(v_amt) ELSE total_refunded END,
        updated_at = NOW()
    WHERE shop_id = p_shop_id
    RETURNING (available_balance + pending_balance + locked_settlement_balance) INTO v_total_equity;

    INSERT INTO public.seller_ledger_entries (
        shop_id, seller_id, order_id, refund_id, entry_type,
        gross_amount, commission_amount, net_amount, balance_after,
        currency, idempotency_key, notes, metadata, created_by
    ) VALUES (
        p_shop_id, v_shop.owner_id, p_order_id, p_refund_id, p_entry_type,
        v_amt, 0, v_amt, v_total_equity,
        COALESCE(v_bal.currency, 'INR'), v_idem_key,
        TRIM(p_reason),
        jsonb_build_object('bucket', p_bucket, 'affectsPlatformEarnings', p_affects_platform_earnings),
        p_admin_id
    ) RETURNING id INTO v_entry_id;

    IF p_affects_platform_earnings THEN
        PERFORM public._append_platform_ledger_entry(
            p_entry_type,
            CASE WHEN (-v_amt) >= 0 THEN 'credit' ELSE 'debit' END,
            p_order_id, NULL, p_shop_id, v_shop.owner_id, p_refund_id, NULL,
            ABS(v_amt), NULL, -v_amt, -v_amt,
            COALESCE(v_bal.currency, 'INR'),
            'plat:' || v_idem_key,
            'Counter-entry for seller ' || p_entry_type || ': ' || TRIM(p_reason),
            jsonb_build_object('sellerLedgerEntryId', v_entry_id),
            p_admin_id
        );
    END IF;

    SELECT * INTO v_bal FROM public.seller_balances WHERE shop_id = p_shop_id;
    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'entryId', v_entry_id,
        'shopId', p_shop_id,
        'availableBalance', v_bal.available_balance,
        'pendingBalance', v_bal.pending_balance
    );
END;
$$;

-- ============================================================================
-- 9. UPDATE COMMISSION RATE ATOMIC (GLOBAL DEFAULT OR PER-SHOP + AUDIT)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_commission_rate_atomic(
    p_admin_id UUID,
    p_shop_id UUID DEFAULT NULL,
    p_new_rate_bps INTEGER DEFAULT 1000,
    p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prev_bps INTEGER;
    v_shop RECORD;
    v_settings RECORD;
    v_scope TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF p_new_rate_bps IS NULL OR p_new_rate_bps < 0 OR p_new_rate_bps > 10000 THEN
        RAISE EXCEPTION 'INVALID_COMMISSION_RATE: Commission rate must be between 0 and 10000 bps (0%% to 100%%).';
    END IF;

    IF NULLIF(TRIM(p_reason), '') IS NULL THEN
        RAISE EXCEPTION 'REASON_REQUIRED: A reason is mandatory when updating commission rates.';
    END IF;

    IF p_shop_id IS NULL THEN
        INSERT INTO public.platform_finance_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
        SELECT * INTO v_settings FROM public.platform_finance_settings WHERE id = 1 FOR UPDATE;
        v_prev_bps := v_settings.default_commission_rate_bps;
        v_scope := 'global_default';

        UPDATE public.platform_finance_settings
        SET default_commission_rate_bps = p_new_rate_bps,
            updated_by = p_admin_id,
            updated_at = NOW()
        WHERE id = 1;
    ELSE
        SELECT * INTO v_shop FROM public.shops WHERE id = p_shop_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'SHOP_NOT_FOUND: Shop % not found.', p_shop_id;
        END IF;
        v_prev_bps := COALESCE(v_shop.commission_rate_bps, 1000);
        v_scope := 'shop_override';

        UPDATE public.shops
        SET commission_rate_bps = p_new_rate_bps
        WHERE id = p_shop_id;
    END IF;

    INSERT INTO public.commission_rate_audit_logs (
        shop_id, scope, previous_rate_bps, new_rate_bps, reason, changed_by
    ) VALUES (
        p_shop_id, v_scope, v_prev_bps, p_new_rate_bps, TRIM(p_reason), p_admin_id
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'scope', v_scope,
        'shopId', p_shop_id,
        'previousRateBps', v_prev_bps,
        'newRateBps', p_new_rate_bps
    );
END;
$$;

-- ============================================================================
-- 10. BACKFILL PLATFORM LEDGER ENTRIES FOR EXISTING CREDITED ORDERS & REFUNDS
-- ============================================================================
DO $$
DECLARE
    v_so RECORD;
    v_r RECORD;
    v_so_sub RECORD;
    v_subsidy NUMERIC(14,2);
    v_comm NUMERIC(14,2);
    v_gross NUMERIC(14,2);
    v_so_share NUMERIC(14,2);
    v_so_comm_rev NUMERIC(14,2);
BEGIN
    FOR v_so IN
        SELECT so.*, o.currency AS order_currency
        FROM public.seller_orders so
        JOIN public.orders o ON o.id = so.order_id
        WHERE EXISTS (
            SELECT 1 FROM public.seller_ledger_entries sle
            WHERE sle.seller_order_id = so.id AND sle.entry_type = 'order_credit'
        )
        ORDER BY so.created_at ASC, so.id ASC
    LOOP
        v_subsidy := COALESCE(v_so.platform_coupon_subsidy, 0)::NUMERIC(14,2)
            + COALESCE(v_so.platform_promo_subsidy, 0)::NUMERIC(14,2)
            + COALESCE(v_so.platform_loyalty_subsidy, 0)::NUMERIC(14,2);
        v_gross := v_so.total_amount::NUMERIC + v_subsidy;
        v_comm := COALESCE(v_so.commission_amount, 0);

        IF v_comm > 0 THEN
            PERFORM public._append_platform_ledger_entry(
                'commission_earned', 'credit',
                v_so.order_id, v_so.id, v_so.shop_id, v_so.seller_id, NULL, NULL,
                v_gross, v_so.commission_rate_bps, v_comm, v_comm,
                COALESCE(v_so.currency, v_so.order_currency, 'INR'),
                'plat:comm:' || v_so.id::TEXT,
                'Backfill commission earned on ' || v_so.seller_order_number,
                jsonb_build_object('sellerOrderNumber', v_so.seller_order_number, 'shopName', v_so.shop_name_snapshot),
                NULL
            );
        END IF;

        IF v_subsidy > 0 THEN
            PERFORM public._append_platform_ledger_entry(
                'subsidy_expense', 'debit',
                v_so.order_id, v_so.id, v_so.shop_id, v_so.seller_id, NULL, NULL,
                v_gross, v_so.commission_rate_bps, -v_subsidy, -v_subsidy,
                COALESCE(v_so.currency, v_so.order_currency, 'INR'),
                'plat:subsidy:' || v_so.id::TEXT,
                'Backfill platform subsidy on ' || v_so.seller_order_number,
                jsonb_build_object('backfill', TRUE),
                NULL
            );
        END IF;
    END LOOP;

    FOR v_r IN
        SELECT r.*, o.grand_total
        FROM public.refunds r
        JOIN public.orders o ON o.id = r.order_id
        WHERE r.status = 'succeeded'
          AND COALESCE(r.commission_reversed_amount, 0) > 0
        ORDER BY r.created_at ASC, r.id ASC
    LOOP
        IF v_r.shop_id IS NOT NULL THEN
            PERFORM public._append_platform_ledger_entry(
                'commission_reversed', 'debit',
                v_r.order_id, v_r.seller_order_id, v_r.shop_id, v_r.seller_id, v_r.id, NULL,
                v_r.approved_amount, NULL, -v_r.commission_reversed_amount, -v_r.commission_reversed_amount,
                v_r.currency,
                'plat:comm_rev:' || v_r.id::TEXT,
                'Backfill commission reversed for refund ' || v_r.refund_number,
                jsonb_build_object('refundNumber', v_r.refund_number),
                NULL
            );
        ELSE
            FOR v_so_sub IN
                SELECT so.*, COALESCE(sh.commission_rate_bps, 1000) AS shop_bps
                FROM public.seller_orders so
                JOIN public.shops sh ON sh.id = so.shop_id
                WHERE so.order_id = v_r.order_id
                ORDER BY so.id ASC
            LOOP
                v_so_share := ROUND((v_so_sub.total_amount::NUMERIC / GREATEST(1, v_r.grand_total::NUMERIC)) * v_r.approved_amount, 2);
                v_so_comm_rev := ROUND((v_so_share * COALESCE(v_so_sub.commission_rate_bps, v_so_sub.shop_bps, 1000)) / 10000.0, 2);
                IF v_so_comm_rev > 0 THEN
                    PERFORM public._append_platform_ledger_entry(
                        'commission_reversed', 'debit',
                        v_r.order_id, v_so_sub.id, v_so_sub.shop_id, v_so_sub.seller_id, v_r.id, NULL,
                        v_so_share, COALESCE(v_so_sub.commission_rate_bps, v_so_sub.shop_bps, 1000), -v_so_comm_rev, -v_so_comm_rev,
                        v_r.currency,
                        'plat:comm_rev:' || v_r.id::TEXT || ':' || v_so_sub.id::TEXT,
                        'Backfill commission reversed for full-order refund ' || v_r.refund_number,
                        jsonb_build_object('refundNumber', v_r.refund_number),
                        NULL
                    );
                END IF;
            END LOOP;
        END IF;
    END LOOP;
END $$;

-- ============================================================================
-- 11. GRANT EXECUTE ONLY TO SERVICE_ROLE
-- ============================================================================
REVOKE ALL ON FUNCTION public._append_platform_ledger_entry(TEXT, TEXT, UUID, UUID, UUID, UUID, UUID, UUID, NUMERIC, INTEGER, NUMERIC, NUMERIC, CHAR, TEXT, TEXT, JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._append_platform_ledger_entry(TEXT, TEXT, UUID, UUID, UUID, UUID, UUID, UUID, NUMERIC, INTEGER, NUMERIC, NUMERIC, CHAR, TEXT, TEXT, JSONB, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.record_seller_order_sale_atomic(UUID, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_seller_order_sale_atomic(UUID, BOOLEAN, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_refund_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT, UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_refund_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT, UUID, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.request_seller_settlement_atomic(UUID, UUID, TEXT, UUID, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_seller_settlement_atomic(UUID, UUID, TEXT, UUID, NUMERIC, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.review_settlement_request_atomic(UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_settlement_request_atomic(UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.complete_settlement_payout_atomic(UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_settlement_payout_atomic(UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.fail_settlement_payout_atomic(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_settlement_payout_atomic(UUID, UUID, TEXT, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public.admin_adjust_seller_balance_atomic(UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, UUID, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_adjust_seller_balance_atomic(UUID, UUID, TEXT, NUMERIC, TEXT, TEXT, UUID, UUID, BOOLEAN, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.update_commission_rate_atomic(UUID, UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_commission_rate_atomic(UUID, UUID, INTEGER, TEXT) TO service_role;
