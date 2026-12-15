-- ============================================================================
-- DEEDA-MART: AUTOMATIC REFUND LEDGER & ATOMIC RECONCILIATION FOR TIMED-OUT
--             OR UNFULFILLABLE CAPTURED PAYMENTS
-- Migration: 010_payment_timeout_refund_atomic.sql
--
-- Changes:
--   1. Adds public.record_timeout_refund_atomic(...) RPC:
--      - Locks orders -> payments -> payment_attempts -> seller_orders -> products.
--      - Records immutable 'capture' (succeeded) + 'refund' (succeeded/pending)
--        entries in public.transactions without colliding on unique constraints.
--      - Marks payments.status = 'refunded', orders.payment_status = 'refunded',
--        orders.status = 'payment_failed' (unless cancelled), and seller_orders
--        = 'payment_failed', restoring reserved stock if still pending.
--   2. Restricts EXECUTE solely to service_role.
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
    v_item RECORD;
    v_transitioned_so_ids UUID[] := ARRAY[]::UUID[];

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

    -- 5. Contract Validation
    IF UPPER(TRIM(COALESCE(p_currency, 'INR'))) <> UPPER(TRIM(v_payment.currency)) THEN
        RAISE EXCEPTION 'CURRENCY_MISMATCH: Refund currency % does not match payment currency %.', p_currency, v_payment.currency;
    END IF;

    IF ROUND(p_amount::NUMERIC) <> ROUND(v_payment.amount::NUMERIC) THEN
        RAISE EXCEPTION 'AMOUNT_MISMATCH: Refund amount % does not match payment amount %.', p_amount, v_payment.amount;
    END IF;

    -- 6. Idempotency Check on gateway refund reference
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

    -- 7. Record underlying gateway capture (succeeded) so financial ledger balances capture vs refund
    v_capture_idem_key := COALESCE(NULLIF(TRIM(v_attempt.idempotency_key), ''), v_attempt.id::TEXT)
        || ':capture:' || p_gateway_payment_id;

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
        v_capture_idem_key,
        COALESCE(p_gateway_response, '{}'::JSONB),
        'Captured at gateway prior to auto-refund: ' || v_reason,
        v_now,
        v_now,
        v_now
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

    -- 8. Record refund ledger entry
    v_refund_tx_status := CASE
        WHEN LOWER(TRIM(COALESCE(p_refund_status, 'processed'))) IN ('processed', 'succeeded') THEN 'succeeded'
        ELSE 'pending'
    END;

    v_refund_idem_key := COALESCE(NULLIF(TRIM(v_attempt.idempotency_key), ''), v_attempt.id::TEXT)
        || ':refund:' || p_gateway_refund_id;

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
        p_gateway_refund_id,
        'refund',
        v_refund_tx_status,
        v_payment.amount,
        v_refund_idem_key,
        COALESCE(p_gateway_response, '{}'::JSONB),
        v_reason,
        v_now,
        v_now,
        v_now
    )
    RETURNING id INTO v_refund_tx_id;

    -- 9. Update attempt & payment to refunded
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

    -- 10. Update parent order -> payment_failed + payment_status='refunded' (keep cancelled if already cancelled)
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
        v_reason || ' (Refund ID: ' || p_gateway_refund_id || ')',
        v_now
    );

    -- 11. Fail pending seller sub-orders and release reserved stock deterministically (never double-restock)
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
                v_reason,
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

REVOKE ALL ON FUNCTION public.record_timeout_refund_atomic(UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_timeout_refund_atomic(UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB) TO service_role;
