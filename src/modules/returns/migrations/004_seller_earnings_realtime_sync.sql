-- ============================================================================
-- DEEDA-MART: REAL-TIME SELLER EARNINGS LEDGER & AVAILABLE BALANCE SYNC
-- Migration: 004_seller_earnings_realtime_sync.sql
--
-- Fixes:
--   1. Fixes record_seller_order_sale_atomic so 'delivered', 'returned', and
--      'partially_returned' seller_orders credit/release to available_balance
--      instead of getting stuck in pending_balance after Step 5 return sync.
--   2. Prevents double-crediting if an older 'backfill:order_credit:' row
--      already exists for seller_order_id.
--   3. Adds lightweight triggers on seller_orders (status changes) and orders
--      (payment_status -> 'paid') so every confirmed/paid sale immediately
--      records its 'order_credit' in pending_balance and automatically releases
--      it to available_balance upon delivery.
--   4. Repairs existing balances where delivered/partially_returned orders had
--      net earnings stuck in pending_balance, and backfills missing order_credit
--      rows for existing paid/delivered non-refunded seller_orders.
-- ============================================================================

-- 1. UPGRADE record_seller_order_sale_atomic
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
    v_refunded_net NUMERIC(14,2) := 0;
    v_release_amt NUMERIC(14,2) := 0;
    v_is_delivered_or_settled BOOLEAN := FALSE;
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

    v_is_delivered_or_settled :=
        p_mark_available
        OR v_so.status IN ('delivered', 'returned', 'partially_returned')
        OR v_so.delivered_at IS NOT NULL;

    v_credit_key := 'sale:order_credit:' || v_so.id::TEXT;
    v_release_key := 'sale:release_available:' || v_so.id::TEXT;

    IF NOT EXISTS (
        SELECT 1 FROM public.seller_ledger_entries
        WHERE seller_order_id = v_so.id
          AND entry_type = 'order_credit'
    ) THEN
        v_comm_bps := COALESCE(v_so.commission_rate_bps, v_shop.commission_rate_bps, 1000);
        v_comm_amt := ROUND((v_so.total_amount::NUMERIC * v_comm_bps) / 10000.0, 2);
        v_net_amt := ROUND(v_so.total_amount::NUMERIC - v_comm_amt, 2);

        UPDATE public.seller_orders
        SET commission_rate_bps = v_comm_bps,
            commission_amount = v_comm_amt,
            net_seller_amount = v_net_amt
        WHERE id = v_so.id;

        UPDATE public.seller_balances
        SET available_balance = CASE WHEN v_is_delivered_or_settled THEN available_balance + v_net_amt ELSE available_balance END,
            pending_balance = CASE WHEN NOT v_is_delivered_or_settled THEN pending_balance + v_net_amt ELSE pending_balance END,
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

-- 2. TRIGGER HELPERS TO RECORD SELLER CREDITS ON PLACEMENT/PAYMENT & RELEASE ON DELIVERY
CREATE OR REPLACE FUNCTION public.sync_seller_ledger_on_seller_order_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order RECORD;
BEGIN
    IF NEW.status IN ('pending', 'payment_failed', 'cancelled', 'rejected') THEN
        RETURN NEW;
    END IF;

    SELECT id, payment_status, payment_method
    INTO v_order
    FROM public.orders
    WHERE id = NEW.order_id;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF v_order.payment_status IN ('paid', 'partially_refunded', 'refunded')
       OR NEW.status IN ('delivered', 'returned', 'partially_returned') THEN
        PERFORM public.record_seller_order_sale_atomic(
            NEW.id,
            NEW.status IN ('delivered', 'returned', 'partially_returned'),
            NULL
        );
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seller_orders_sync_earnings_ledger ON public.seller_orders;
CREATE TRIGGER trg_seller_orders_sync_earnings_ledger
    AFTER INSERT OR UPDATE OF status ON public.seller_orders
    FOR EACH ROW EXECUTE FUNCTION public.sync_seller_ledger_on_seller_order_change();

CREATE OR REPLACE FUNCTION public.sync_seller_ledger_on_order_paid()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_so RECORD;
BEGIN
    IF NEW.payment_status IN ('paid', 'partially_refunded', 'refunded')
       AND OLD.payment_status IS DISTINCT FROM NEW.payment_status THEN
        FOR v_so IN
            SELECT id, status
            FROM public.seller_orders
            WHERE order_id = NEW.id
              AND status NOT IN ('pending', 'payment_failed', 'cancelled', 'rejected')
            ORDER BY id ASC
        LOOP
            PERFORM public.record_seller_order_sale_atomic(
                v_so.id,
                v_so.status IN ('delivered', 'returned', 'partially_returned'),
                NULL
            );
        END LOOP;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_paid_sync_earnings_ledger ON public.orders;
CREATE TRIGGER trg_orders_paid_sync_earnings_ledger
    AFTER UPDATE OF payment_status ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.sync_seller_ledger_on_order_paid();

-- 3. BACKFILL MISSING ORDER CREDITS & RELEASE STUCK PENDING BALANCES FOR DELIVERED/RETURNED ORDERS
DO $$
DECLARE
    v_so RECORD;
BEGIN
    FOR v_so IN
        SELECT so.id, so.status
        FROM public.seller_orders so
        JOIN public.orders o ON o.id = so.order_id
        WHERE so.status NOT IN ('pending', 'payment_failed', 'cancelled', 'rejected')
          AND (
              o.payment_status IN ('paid', 'partially_refunded', 'refunded')
              OR so.status IN ('delivered', 'returned', 'partially_returned')
          )
        ORDER BY so.created_at ASC, so.id ASC
    LOOP
        PERFORM public.record_seller_order_sale_atomic(
            v_so.id,
            v_so.status IN ('delivered', 'returned', 'partially_returned'),
            NULL
        );
    END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.record_seller_order_sale_atomic(UUID, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_seller_order_sale_atomic(UUID, BOOLEAN, UUID) TO service_role;
