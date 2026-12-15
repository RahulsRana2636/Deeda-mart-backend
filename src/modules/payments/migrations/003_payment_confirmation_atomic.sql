-- ============================================================================
-- DEEDA-MART: WP-02 ATOMIC PAYMENT CONFIRMATION & GATEWAY SYNC
-- Migration 003: Implements confirm_payment_atomic and fail_payment_attempt_atomic
--
-- Findings Addressed:
--   - F-02: Payment confirmation TOCTOU race with cancellation (DP-04)
--   - F-04: Non-atomic payment confirmation across independent PostgREST calls
--   - F-05: Older payment attempts overwriting newer retries
--   - F-12: Suppressed transaction creation errors in ledger
--   - F-14: Incorrect parent payment_status during retries
--   - F-16: Duplicate order_status_history rows under concurrent verification
--
-- Lock Hierarchy:
--   orders (Parent) -> payments -> payment_attempts -> seller_orders (id ASC)
--
-- Security:
--   SECURITY DEFINER with fixed search_path = public, pg_temp
--   Permissions granted EXCLUSIVELY to service_role
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. confirm_payment_atomic
-- ----------------------------------------------------------------------------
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
    -- Snapshot variables
    v_pa_payment_id UUID;
    v_order_id UUID;
    v_user_id UUID;
    
    -- Locked row buffers
    v_order RECORD;
    v_payment RECORD;
    v_attempt RECORD;
    v_existing_tx RECORD;
    
    -- State and result variables
    v_now TIMESTAMPTZ := NOW();
    v_should_advance_status BOOLEAN := FALSE;
    v_is_overpayment BOOLEAN := FALSE;
    v_tx_id UUID;
    v_detected_method TEXT;
    v_order_history_reason TEXT;
    v_tx_notes TEXT;
    v_result JSONB;
BEGIN
    -- Enforce bounded lock wait timeout to fail fast on contention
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

    -- 2. Step 1 of Lock Hierarchy: Lock parent order FIRST
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Parent order % does not exist.', v_order_id;
    END IF;

    -- 3. Step 2 of Lock Hierarchy: Lock payments row SECOND
    SELECT * INTO v_payment
    FROM public.payments
    WHERE id = v_pa_payment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND: Parent payment record % does not exist.', v_pa_payment_id;
    END IF;

    -- 4. Step 3 of Lock Hierarchy: Lock payment_attempts row THIRD
    SELECT * INTO v_attempt
    FROM public.payment_attempts
    WHERE id = p_payment_attempt_id
    FOR UPDATE;

    -- 5. Gateway Contract Validation
    -- Currency validation
    IF UPPER(TRIM(p_currency)) <> UPPER(TRIM(v_payment.currency)) THEN
        RAISE EXCEPTION 'CURRENCY_MISMATCH: Gateway currency % does not match payment currency %.', p_currency, v_payment.currency;
    END IF;

    -- Amount validation (Integer INR / Normalized comparison)
    IF ROUND(p_amount::NUMERIC) <> ROUND(v_payment.amount::NUMERIC) THEN
        RAISE EXCEPTION 'AMOUNT_MISMATCH: Gateway amount % does not match expected payment amount %.', p_amount, v_payment.amount;
    END IF;

    -- Gateway Order ID integrity validation (if attempt recorded one)
    IF v_attempt.gateway_order_id IS NOT NULL AND p_gateway_order_id IS NOT NULL THEN
        IF TRIM(v_attempt.gateway_order_id) <> TRIM(p_gateway_order_id) THEN
            RAISE EXCEPTION 'GATEWAY_ORDER_MISMATCH: Gateway order ID % does not match attempt gateway order %.', p_gateway_order_id, v_attempt.gateway_order_id;
        END IF;
    END IF;

    -- 6. Idempotency Check: Existing Capture Transaction (F-16 & Duplicate Gateway Ingestion)
    SELECT * INTO v_existing_tx
    FROM public.transactions
    WHERE gateway = 'razorpay'
      AND gateway_transaction_id = p_gateway_payment_id
      AND type = 'capture';

    IF FOUND AND v_existing_tx.status = 'succeeded' THEN
        -- Exactly this gateway payment was already confirmed and committed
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

    -- 7. Normalize payment method
    v_detected_method := COALESCE(p_payment_method, v_payment.payment_method, v_attempt.payment_method);

    -- 8. Overpayment / Dual Capture Detection across multiple attempts
    IF v_payment.status = 'paid' AND v_payment.gateway_payment_id IS NOT NULL AND v_payment.gateway_payment_id <> p_gateway_payment_id THEN
        v_is_overpayment := TRUE;
    END IF;

    -- 9. Determine Status Advancement and Cancellation Policy (DP-04)
    IF v_order.status IN ('cancelled', 'partially_cancelled') THEN
        -- DP-04: Legitimate capture on cancelled order
        -- Record payment as paid, record transaction, but NEVER revive cancelled order!
        v_should_advance_status := FALSE;
        v_order_history_reason := 'Payment captured for cancelled order (' || p_gateway_payment_id || ') - pending refund reconciliation';
        v_tx_notes := 'OVERPAYMENT_OR_CANCELLED: Payment captured for cancelled order (first gateway ref: ' || COALESCE(v_payment.gateway_payment_id, 'none') || ')';
    ELSIF v_order.status = 'pending_payment' THEN
        -- Standard initial checkout confirmation
        v_should_advance_status := TRUE;
        v_order_history_reason := 'Payment confirmed successfully (' || p_gateway_payment_id || ')';
        v_tx_notes := NULL;
    ELSE
        -- Fulfillment non-regression: Order was already confirmed, processing, shipped, or delivered
        v_should_advance_status := FALSE;
        v_order_history_reason := 'Payment confirmed for order in status ' || v_order.status || ' (' || p_gateway_payment_id || ')';
        v_tx_notes := CASE WHEN v_is_overpayment THEN 'OVERPAYMENT_DETECTED: Multiple captured attempts' ELSE NULL END;
    END IF;

    -- 10. Update payment_attempts record
    UPDATE public.payment_attempts
    SET status = 'succeeded',
        gateway_payment_id = p_gateway_payment_id,
        payment_method = v_detected_method,
        gateway_response = COALESCE(p_gateway_response, gateway_response),
        completed_at = v_now,
        updated_at = v_now
    WHERE id = v_attempt.id;

    -- 11. Update payments record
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

    -- 12. Record in public.transactions (Immutable Financial Ledger - F-12)
    -- Must succeed atomically or entire transaction rolls back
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

    -- 13. Update orders and order_status_history
    IF v_order.status IN ('cancelled', 'partially_cancelled') THEN
        -- DP-04: Set payment_status = 'paid' without changing business status
        UPDATE public.orders
        SET payment_status = 'paid',
            updated_at = v_now
        WHERE id = v_order.id;

        -- Record history exactly once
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
        -- Advance status from pending_payment to confirmed
        UPDATE public.orders
        SET status = 'confirmed',
            payment_status = 'paid',
            updated_at = v_now
        WHERE id = v_order.id;

        -- Step 4 of Lock Hierarchy: Lock and advance seller orders (ORDER BY id ASC)
        UPDATE public.seller_orders
        SET status = 'confirmed',
            updated_at = v_now
        WHERE order_id = v_order.id
          AND status = 'pending';

        -- Record order status history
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
            'confirmed',
            v_user_id,
            v_order_history_reason,
            v_now
        );
    ELSE
        -- Order already confirmed/shipped/delivered: only update payment_status if not already paid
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

    -- 14. Return authoritative confirmation response
    v_result := jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'orderId', v_order.id,
        'paymentId', v_payment.id,
        'paymentAttemptId', v_attempt.id,
        'transactionId', v_tx_id,
        'gatewayPaymentId', p_gateway_payment_id,
        'paymentStatus', 'paid',
        'orderStatus', CASE WHEN v_should_advance_status THEN 'confirmed' ELSE v_order.status END,
        'paymentMethod', v_detected_method,
        'amount', v_payment.amount,
        'currency', v_payment.currency,
        'isOverpayment', v_is_overpayment,
        'paidAt', v_now,
        'message', 'Payment verified and captured successfully'
    );

    RETURN v_result;
END;
$$;


-- ----------------------------------------------------------------------------
-- 2. fail_payment_attempt_atomic (F-05 & F-14)
-- ----------------------------------------------------------------------------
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
    
    v_now TIMESTAMPTZ := NOW();
    v_is_stale_attempt BOOLEAN := FALSE;
    v_updated_parent_status BOOLEAN := FALSE;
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

    -- If this attempt is already succeeded or failed, idempotent return
    IF v_attempt.status IN ('succeeded', 'failed') THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'isIdempotentReplay', TRUE,
            'paymentAttemptId', v_attempt.id,
            'attemptStatus', v_attempt.status,
            'paymentStatus', v_payment.status,
            'orderPaymentStatus', v_order.payment_status,
            'isStaleAttempt', (v_attempt.attempt_number < v_payment.attempt_number)
        );
    END IF;

    -- 5. Mark attempt as failed
    UPDATE public.payment_attempts
    SET status = 'failed',
        failure_code = p_failure_code,
        failure_message = p_failure_message,
        gateway_payment_id = COALESCE(p_gateway_payment_id, gateway_payment_id),
        completed_at = v_now,
        updated_at = v_now
    WHERE id = v_attempt.id;

    -- 6. Check F-05 / F-14 Stale Attempt Protection:
    -- An older attempt failing MUST NEVER overwrite a newer attempt or an already paid payment!
    IF v_payment.status = 'paid' THEN
        -- Payment was already captured (by this or another attempt). Do not alter parent!
        v_is_stale_attempt := TRUE;
    ELSIF v_attempt.attempt_number < v_payment.attempt_number THEN
        -- A newer retry attempt has already been created/initiated! Do not alter parent!
        v_is_stale_attempt := TRUE;
    ELSE
        -- This was the latest active attempt and it failed
        UPDATE public.payments
        SET status = 'failed',
            failure_reason = p_failure_message,
            updated_at = v_now
        WHERE id = v_payment.id;

        -- Update parent order payment_status to 'failed' if not paid
        IF v_order.payment_status <> 'paid' THEN
            UPDATE public.orders
            SET payment_status = 'failed',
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
                COALESCE(p_failure_message, 'Payment attempt failed'),
                v_now
            );
            v_updated_parent_status := TRUE;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'isIdempotentReplay', FALSE,
        'paymentAttemptId', v_attempt.id,
        'attemptStatus', 'failed',
        'paymentStatus', CASE WHEN v_is_stale_attempt THEN v_payment.status ELSE 'failed' END,
        'orderPaymentStatus', CASE WHEN v_updated_parent_status THEN 'failed' ELSE v_order.payment_status END,
        'isStaleAttempt', v_is_stale_attempt
    );
END;
$$;


-- ----------------------------------------------------------------------------
-- 3. Grants & Security Hardening
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payment_atomic(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_payment_attempt_atomic(UUID, TEXT, TEXT, TEXT) TO service_role;
