-- ============================================================================
-- DEEDA-MART: WEBHOOK TIMEOUT FAILED TRANSACTION & STALE ORDER EXPIRY SUPPORT
-- Migration: 009_payment_timeout_failed_transaction.sql
--
-- Changes:
--   1. Replaces fail_payment_attempt_atomic with a 5-arg signature adding
--      p_record_failed_transaction BOOLEAN DEFAULT FALSE.
--   2. When p_record_failed_transaction = TRUE for non-stale, unpaid attempts:
--      - Inserts a failed 'capture' entry into public.transactions with
--        gateway_transaction_id = NULL and a suffixed idempotency_key so a
--        real delayed webhook with a gateway payment ID never collides.
--      - Marks payment_attempts, payments, orders, and seller_orders as failed /
--        payment_failed and restores reserved inventory deterministically.
--   3. Preserves service_role-only EXECUTE grants.
-- ============================================================================

DROP FUNCTION IF EXISTS public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT);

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
    v_item RECORD;
    v_transitioned_so_ids UUID[] := ARRAY[]::UUID[];

    v_now TIMESTAMPTZ := NOW();
    v_is_stale_attempt BOOLEAN := FALSE;
    v_updated_parent_status BOOLEAN := FALSE;
    v_new_order_status TEXT;
    v_failed_tx_id UUID := NULL;
    v_tx_idempotency_key TEXT;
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

        -- Record a failed capture transaction entry when requested (e.g. webhook disconnected/timeout)
        IF p_record_failed_transaction AND COALESCE(v_payment.amount, 0) > 0 THEN
            v_tx_idempotency_key := COALESCE(NULLIF(TRIM(v_attempt.idempotency_key), ''), v_attempt.id::TEXT)
                || ':' || LOWER(COALESCE(NULLIF(TRIM(p_failure_code), ''), 'failed')) || '-failed';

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
                failure_code,
                failure_message,
                notes,
                processed_at,
                created_at,
                updated_at
            ) VALUES (
                v_payment.id,
                v_attempt.id,
                v_payment.currency,
                'razorpay',
                NULL,
                'capture',
                'failed',
                v_payment.amount,
                v_tx_idempotency_key,
                p_failure_code,
                p_failure_message,
                'NO_WEBHOOK_CONFIRMATION: Transaction failed because webhook did not arrive in time',
                v_now,
                v_now,
                v_now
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
        'transactionId', v_failed_tx_id,
        'isStaleAttempt', v_is_stale_attempt
    );
END;
$$;

REVOKE ALL ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;
