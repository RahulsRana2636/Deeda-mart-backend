-- ============================================================================
-- DEEDA-MART: PHASE 11 - IMMUTABLE ORDER COUPON SNAPSHOTS & ATOMIC RPCS
-- Migration: 013_order_coupon_snapshots.sql
--
-- Features:
--   1. Extends `orders`, `seller_orders`, and `order_items` with immutable
--      coupon snapshot & discount breakdown columns (with safe backfill).
--   2. Immutability triggers protecting order & seller_order coupon snapshots.
--   3. Upgrades `create_order_atomic` (preserving Phase 6 inventory & Phase 9 GST)
--      to accept `p_coupon_code`, validate all coupon rules under lock, allocate
--      coupon discounts proportionally (largest-remainder), compute post-coupon GST,
--      persist immutable snapshots, and record `coupon_redemptions`.
--   4. DEFERRABLE INITIALLY DEFERRED trigger on `orders.status` to automatically
--      release coupon redemptions on payment_failed / full cancellation and
--      finalize/reclaim on payment confirmation without lock-order deadlocks.
--   5. Upgrades `record_seller_order_sale_atomic` so platform-wide coupons are
--      platform-subsidized in seller earnings while shop coupons reduce payout.
-- ============================================================================

-- Drop immutability triggers first so backfill updates remain safely re-runnable
DROP TRIGGER IF EXISTS trg_orders_coupon_snapshot_immutable ON public.orders;
DROP TRIGGER IF EXISTS trg_seller_orders_coupon_snapshot_immutable ON public.seller_orders;

-- ============================================================================
-- 1. EXTEND ORDERS, SELLER_ORDERS & ORDER_ITEMS WITH COUPON SNAPSHOTS
-- ============================================================================
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS product_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (product_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS coupon_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (coupon_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS coupon_id UUID NULL REFERENCES public.coupons(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS coupon_code_snapshot VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS coupon_snapshot JSONB NULL;

UPDATE public.orders
SET product_discount_total = discount_total,
    coupon_discount_total = 0
WHERE product_discount_total = 0
  AND coupon_discount_total = 0
  AND discount_total > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_discount_breakdown') THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT chk_orders_discount_breakdown
            CHECK (discount_total = product_discount_total + coupon_discount_total);
    END IF;
END $$;

ALTER TABLE public.seller_orders
    ADD COLUMN IF NOT EXISTS product_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (product_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS coupon_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (coupon_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS platform_coupon_subsidy BIGINT NOT NULL DEFAULT 0 CHECK (platform_coupon_subsidy >= 0),
    ADD COLUMN IF NOT EXISTS seller_coupon_discount BIGINT NOT NULL DEFAULT 0 CHECK (seller_coupon_discount >= 0),
    ADD COLUMN IF NOT EXISTS coupon_snapshot JSONB NULL;

UPDATE public.seller_orders
SET product_discount_total = discount_total,
    coupon_discount_total = 0,
    platform_coupon_subsidy = 0,
    seller_coupon_discount = 0
WHERE product_discount_total = 0
  AND coupon_discount_total = 0
  AND discount_total > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_seller_orders_discount_breakdown') THEN
        ALTER TABLE public.seller_orders
            ADD CONSTRAINT chk_seller_orders_discount_breakdown
            CHECK (discount_total = product_discount_total + coupon_discount_total);
    END IF;
END $$;

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS product_discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (product_discount_amount >= 0),
    ADD COLUMN IF NOT EXISTS coupon_discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (coupon_discount_amount >= 0);

UPDATE public.order_items
SET product_discount_amount = discount_amount,
    coupon_discount_amount = 0
WHERE product_discount_amount = 0
  AND coupon_discount_amount = 0
  AND discount_amount > 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_order_items_discount_breakdown') THEN
        ALTER TABLE public.order_items
            ADD CONSTRAINT chk_order_items_discount_breakdown
            CHECK (discount_amount = product_discount_amount + coupon_discount_amount);
    END IF;
END $$;

-- ============================================================================
-- 2. IMMUTABILITY TRIGGERS FOR ORDER & SELLER ORDER COUPON SNAPSHOTS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_order_coupon_snapshot_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.coupon_id IS DISTINCT FROM OLD.coupon_id OR
       NEW.coupon_code_snapshot IS DISTINCT FROM OLD.coupon_code_snapshot OR
       NEW.coupon_discount_total IS DISTINCT FROM OLD.coupon_discount_total OR
       NEW.product_discount_total IS DISTINCT FROM OLD.product_discount_total OR
       NEW.coupon_snapshot IS DISTINCT FROM OLD.coupon_snapshot THEN
        RAISE EXCEPTION 'Order coupon discount snapshots are immutable and cannot be modified after order creation.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_orders_coupon_snapshot_immutable ON public.orders;
CREATE TRIGGER trg_orders_coupon_snapshot_immutable
    BEFORE UPDATE ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.enforce_order_coupon_snapshot_immutability();

CREATE OR REPLACE FUNCTION public.enforce_seller_order_coupon_snapshot_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.coupon_discount_total IS DISTINCT FROM OLD.coupon_discount_total OR
       NEW.product_discount_total IS DISTINCT FROM OLD.product_discount_total OR
       NEW.platform_coupon_subsidy IS DISTINCT FROM OLD.platform_coupon_subsidy OR
       NEW.seller_coupon_discount IS DISTINCT FROM OLD.seller_coupon_discount OR
       NEW.coupon_snapshot IS DISTINCT FROM OLD.coupon_snapshot THEN
        RAISE EXCEPTION 'Seller order coupon snapshots are immutable and cannot be modified after order creation.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_seller_orders_coupon_snapshot_immutable ON public.seller_orders;
CREATE TRIGGER trg_seller_orders_coupon_snapshot_immutable
    BEFORE UPDATE ON public.seller_orders
    FOR EACH ROW EXECUTE FUNCTION public.enforce_seller_order_coupon_snapshot_immutability();

-- ============================================================================
-- 3. UPGRADE create_order_atomic WITH COUPON VALIDATION, ALLOCATION & SNAPSHOT
-- ============================================================================
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_order_atomic(
    p_user_id UUID,
    p_shipping_address_id UUID,
    p_idempotency_key TEXT,
    p_idempotency_hash TEXT,
    p_notes TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT 'cod',
    p_reservation_ttl_seconds INTEGER DEFAULT 900,
    p_buyer_gstin TEXT DEFAULT NULL,
    p_buyer_business_name TEXT DEFAULT NULL,
    p_coupon_code TEXT DEFAULT NULL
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

    v_buyer_gstin TEXT;
    v_buyer_business_name TEXT;
    v_pos_state TEXT;
    v_pos_code CHAR(2);

    v_payment_method TEXT;
    v_initial_order_status TEXT;
    v_initial_seller_status TEXT;
    v_order_history_reason TEXT;
    v_seller_history_reason TEXT;
    v_reservation_ttl INTEGER;
    v_expires_at TIMESTAMPTZ;
    v_now TIMESTAMPTZ := NOW();

    -- Coupon evaluation state
    v_coupon_code TEXT;
    v_coupon RECORD;
    v_coupon_id UUID := NULL;
    v_coupon_code_snapshot VARCHAR(32) := NULL;
    v_coupon_title TEXT := NULL;
    v_coupon_scope TEXT := NULL;
    v_coupon_funded_by TEXT := NULL;
    v_coupon_shop_id UUID := NULL;
    v_coupon_shop_name TEXT;
    v_user_redemption_count INTEGER := 0;
    v_has_prior_order BOOLEAN := FALSE;
    v_is_allowed_user BOOLEAN := FALSE;
    v_eligible_subtotal BIGINT := 0;
    v_raw_coupon_discount BIGINT := 0;
    v_coupon_discount_total BIGINT := 0;
    v_allocated_sum BIGINT := 0;
    v_leftover BIGINT := 0;
    v_alloc_row RECORD;
    v_order_coupon_snapshot JSONB := NULL;
    v_seller_coupon_snapshot JSONB := NULL;

    -- Totals
    v_subtotal BIGINT := 0;
    v_product_discount_total BIGINT := 0;
    v_discount_total BIGINT := 0;
    v_shipping_total BIGINT := 50;
    v_tax_total BIGINT := 0;
    v_grand_total BIGINT := 0;

    -- Per-seller accumulators
    v_seller_shop RECORD;
    v_seller_order_id UUID;
    v_seller_order_number TEXT;
    v_seller_counter INTEGER := 0;
    v_seller_subtotal BIGINT;
    v_seller_product_discount BIGINT;
    v_seller_coupon_discount BIGINT;
    v_seller_discount BIGINT;
    v_seller_platform_subsidy BIGINT;
    v_seller_absorbed_discount BIGINT;
    v_seller_shipping BIGINT;
    v_seller_tax_total BIGINT;
    v_seller_total BIGINT;
    v_seller_taxable_sum NUMERIC(14,2);
    v_seller_cgst_sum NUMERIC(14,2);
    v_seller_sgst_sum NUMERIC(14,2);
    v_seller_igst_sum NUMERIC(14,2);
    v_seller_state_code CHAR(2);
    v_seller_reg_type TEXT;
    v_is_inter_state BOOLEAN;
    v_is_first_seller BOOLEAN := TRUE;

    -- Per-item accumulators
    v_item_row RECORD;
    v_item_line_total BIGINT;
    v_item_unit_price BIGINT;
    v_item_product_discount BIGINT;
    v_item_coupon_discount BIGINT;
    v_item_discount BIGINT;
    v_item_selling_subtotal BIGINT;
    v_item_net_amount NUMERIC(14,2);
    v_item_gst_rate NUMERIC(5,2);
    v_item_taxable NUMERIC(14,2);
    v_item_gst_total NUMERIC(14,2);
    v_item_cgst NUMERIC(14,2);
    v_item_sgst NUMERIC(14,2);
    v_item_igst NUMERIC(14,2);
    v_item_added_tax BIGINT;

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

    v_buyer_gstin := NULLIF(UPPER(TRIM(COALESCE(p_buyer_gstin, ''))), '');
    IF v_buyer_gstin IS NOT NULL AND v_buyer_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$' THEN
        RAISE EXCEPTION 'INVALID_BUYER_GSTIN: Buyer GSTIN % is not a valid 15-character GSTIN.', v_buyer_gstin;
    END IF;
    v_buyer_business_name := NULLIF(TRIM(COALESCE(p_buyer_business_name, '')), '');

    v_coupon_code := NULLIF(UPPER(TRIM(COALESCE(p_coupon_code, ''))), '');
    IF v_coupon_code IS NOT NULL AND v_coupon_code !~ '^[A-Z0-9_-]{3,32}$' THEN
        RAISE EXCEPTION 'INVALID_COUPON_CODE: Coupon code format is invalid.';
    END IF;

    v_reservation_ttl := GREATEST(60, COALESCE(p_reservation_ttl_seconds, 900));
    v_expires_at := v_now + make_interval(secs => v_reservation_ttl);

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
        'subtotal', o.subtotal,
        'discountTotal', o.discount_total,
        'productDiscountTotal', o.product_discount_total,
        'couponDiscountTotal', o.coupon_discount_total,
        'couponCodeSnapshot', o.coupon_code_snapshot,
        'couponSnapshot', o.coupon_snapshot,
        'shippingTotal', o.shipping_total,
        'taxTotal', o.tax_total,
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

    -- 2. Validate Shipping Address & Place of Supply
    SELECT a.* INTO v_address
    FROM public.addresses a
    WHERE a.id = p_shipping_address_id;

    IF v_address.id IS NULL THEN
        RAISE EXCEPTION 'INVALID_ADDRESS: Shipping address does not exist.';
    END IF;

    IF v_address.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Shipping address does not belong to this user.';
    END IF;

    v_pos_state := v_address.state;
    v_pos_code := public._resolve_indian_state_code(v_address.state);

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

    -- Prepare per-transaction temporary staging table for deterministic item pricing & coupon allocation
    CREATE TEMP TABLE IF NOT EXISTS tmp_order_coupon_items (
        product_id UUID NOT NULL,
        shop_id UUID NOT NULL,
        product_name TEXT NOT NULL,
        product_sku TEXT,
        product_image_url TEXT,
        color TEXT,
        size TEXT,
        quantity INTEGER NOT NULL,
        current_qty INTEGER NOT NULL,
        current_res INTEGER NOT NULL,
        track_inventory BOOLEAN NOT NULL,
        hsn_code VARCHAR(8),
        gst_rate NUMERIC(5,2) NOT NULL,
        tax_category TEXT NOT NULL,
        is_tax_inclusive BOOLEAN NOT NULL,
        unit_price BIGINT NOT NULL,
        product_discount BIGINT NOT NULL,
        selling_subtotal BIGINT NOT NULL,
        is_eligible BOOLEAN NOT NULL DEFAULT FALSE,
        allocated_coupon_discount BIGINT NOT NULL DEFAULT 0,
        remainder NUMERIC(20,8) NOT NULL DEFAULT 0
    ) ON COMMIT DROP;

    DELETE FROM pg_temp.tmp_order_coupon_items
    WHERE product_id IS NOT NULL;

    -- 4. Lock and Validate Products in deterministic product_id ASC order FIRST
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
            v_item_product_discount := (ROUND(v_product.price - v_product.discount_price)::BIGINT) * v_cart_item.quantity;
        ELSE
            v_item_product_discount := 0;
        END IF;

        v_item_selling_subtotal := (v_item_unit_price * v_cart_item.quantity) - v_item_product_discount;

        v_subtotal := v_subtotal + (v_item_unit_price * v_cart_item.quantity);
        v_product_discount_total := v_product_discount_total + v_item_product_discount;

        INSERT INTO pg_temp.tmp_order_coupon_items (
            product_id, shop_id, product_name, product_sku, product_image_url,
            color, size, quantity, current_qty, current_res, track_inventory,
            hsn_code, gst_rate, tax_category, is_tax_inclusive,
            unit_price, product_discount, selling_subtotal
        ) VALUES (
            v_product.id, v_product.shop_id, v_product.name, v_product.sku, v_product.image_url,
            v_product.color, v_product.size, v_cart_item.quantity,
            COALESCE(v_product.quantity, 0), COALESCE(v_product.reserved_quantity, 0),
            COALESCE(v_product.track_inventory, TRUE),
            v_product.hsn_code, COALESCE(v_product.gst_rate, 0),
            COALESCE(v_product.tax_category, 'taxable'), COALESCE(v_product.is_tax_inclusive, TRUE),
            v_item_unit_price, v_item_product_discount, v_item_selling_subtotal
        );
    END LOOP;

    -- 4B. Lock, Validate & Allocate Coupon (AFTER products lock to respect lock hierarchy)
    IF v_coupon_code IS NOT NULL THEN
        SELECT c.* INTO v_coupon
        FROM public.coupons c
        WHERE c.code = v_coupon_code
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'COUPON_NOT_FOUND: Coupon code "%" does not exist.', v_coupon_code;
        END IF;

        IF v_coupon.is_active = FALSE THEN
            RAISE EXCEPTION 'COUPON_INACTIVE: Coupon "%" is currently inactive.', v_coupon.code;
        END IF;

        IF v_now < v_coupon.starts_at THEN
            RAISE EXCEPTION 'COUPON_NOT_STARTED: Coupon "%" is not active yet.', v_coupon.code;
        END IF;

        IF v_coupon.expires_at IS NOT NULL AND v_now > v_coupon.expires_at THEN
            RAISE EXCEPTION 'COUPON_EXPIRED: Coupon "%" has expired.', v_coupon.code;
        END IF;

        -- Serialize concurrent checkouts by the same user when enforcing per-user or first-order rules
        IF v_coupon.first_order_only OR v_coupon.usage_limit_per_user IS NOT NULL THEN
            PERFORM 1 FROM public.users u WHERE u.id = p_user_id FOR UPDATE;
        END IF;

        IF v_coupon.is_user_specific THEN
            SELECT EXISTS (
                SELECT 1 FROM public.coupon_allowed_users cau
                WHERE cau.coupon_id = v_coupon.id AND cau.user_id = p_user_id
            ) INTO v_is_allowed_user;

            IF NOT v_is_allowed_user THEN
                RAISE EXCEPTION 'COUPON_NOT_ELIGIBLE_USER: Coupon "%" is not assigned to your account.', v_coupon.code;
            END IF;
        END IF;

        IF v_coupon.first_order_only THEN
            SELECT EXISTS (
                SELECT 1 FROM public.orders o
                WHERE o.user_id = p_user_id
                  AND o.status NOT IN ('payment_failed', 'cancelled')
            ) INTO v_has_prior_order;

            IF v_has_prior_order THEN
                RAISE EXCEPTION 'COUPON_FIRST_ORDER_ONLY: Coupon "%" is valid on your first order only.', v_coupon.code;
            END IF;
        END IF;

        IF v_coupon.usage_limit_total IS NOT NULL AND v_coupon.usage_count >= v_coupon.usage_limit_total THEN
            RAISE EXCEPTION 'COUPON_USAGE_LIMIT_REACHED: Coupon "%" has reached its maximum redemption limit.', v_coupon.code;
        END IF;

        IF v_coupon.usage_limit_per_user IS NOT NULL THEN
            SELECT COUNT(*)::INTEGER INTO v_user_redemption_count
            FROM public.coupon_redemptions cr
            WHERE cr.coupon_id = v_coupon.id
              AND cr.user_id = p_user_id
              AND cr.status IN ('reserved', 'redeemed');

            IF v_user_redemption_count >= v_coupon.usage_limit_per_user THEN
                RAISE EXCEPTION 'COUPON_USER_LIMIT_REACHED: You have already used coupon "%" the maximum number of times.', v_coupon.code;
            END IF;
        END IF;

        IF v_coupon.scope = 'shop' THEN
            SELECT s.name INTO v_coupon_shop_name FROM public.shops s WHERE s.id = v_coupon.shop_id;
            UPDATE pg_temp.tmp_order_coupon_items
            SET is_eligible = (shop_id = v_coupon.shop_id)
            WHERE product_id IS NOT NULL;
        ELSE
            v_coupon_shop_name := NULL;
            UPDATE pg_temp.tmp_order_coupon_items
            SET is_eligible = TRUE
            WHERE product_id IS NOT NULL;
        END IF;

        SELECT COALESCE(SUM(selling_subtotal), 0)::BIGINT
        INTO v_eligible_subtotal
        FROM pg_temp.tmp_order_coupon_items
        WHERE is_eligible = TRUE;

        IF v_eligible_subtotal <= 0 THEN
            IF v_coupon.scope = 'shop' THEN
                RAISE EXCEPTION 'COUPON_NO_ELIGIBLE_ITEMS: Coupon "%" is only valid on items from %.',
                    v_coupon.code, COALESCE(v_coupon_shop_name, 'the selected shop');
            ELSE
                RAISE EXCEPTION 'COUPON_NO_ELIGIBLE_ITEMS: No eligible items found for coupon "%".', v_coupon.code;
            END IF;
        END IF;

        IF v_eligible_subtotal < v_coupon.min_order_value THEN
            RAISE EXCEPTION 'COUPON_MIN_ORDER_NOT_MET: Minimum eligible order value of INR % is required to apply "%".',
                v_coupon.min_order_value, v_coupon.code;
        END IF;

        IF v_coupon.discount_type = 'fixed' THEN
            v_raw_coupon_discount := ROUND(v_coupon.discount_value)::BIGINT;
        ELSE
            v_raw_coupon_discount := ROUND((v_eligible_subtotal::NUMERIC * v_coupon.discount_value) / 100.0)::BIGINT;
            IF v_coupon.max_discount_amount IS NOT NULL THEN
                v_raw_coupon_discount := LEAST(v_raw_coupon_discount, v_coupon.max_discount_amount);
            END IF;
        END IF;

        v_coupon_discount_total := GREATEST(0, LEAST(v_raw_coupon_discount, v_eligible_subtotal));

        IF v_coupon_discount_total <= 0 THEN
            RAISE EXCEPTION 'COUPON_ZERO_DISCOUNT: Coupon "%" does not yield a discount on the current items.', v_coupon.code;
        END IF;

        -- Largest-remainder proportional allocation across eligible items
        IF v_coupon_discount_total > 0 THEN
            UPDATE pg_temp.tmp_order_coupon_items
            SET allocated_coupon_discount = LEAST(
                    selling_subtotal,
                    FLOOR((v_coupon_discount_total::NUMERIC * selling_subtotal::NUMERIC) / v_eligible_subtotal::NUMERIC)::BIGINT
                ),
                remainder = ((v_coupon_discount_total::NUMERIC * selling_subtotal::NUMERIC) / v_eligible_subtotal::NUMERIC)
                    - FLOOR((v_coupon_discount_total::NUMERIC * selling_subtotal::NUMERIC) / v_eligible_subtotal::NUMERIC)
            WHERE is_eligible = TRUE AND selling_subtotal > 0;

            SELECT COALESCE(SUM(allocated_coupon_discount), 0)::BIGINT
            INTO v_allocated_sum
            FROM pg_temp.tmp_order_coupon_items
            WHERE is_eligible = TRUE;

            v_leftover := v_coupon_discount_total - v_allocated_sum;

            IF v_leftover > 0 THEN
                FOR v_alloc_row IN
                    SELECT product_id
                    FROM pg_temp.tmp_order_coupon_items
                    WHERE is_eligible = TRUE
                      AND allocated_coupon_discount < selling_subtotal
                    ORDER BY remainder DESC, product_id ASC
                    LIMIT v_leftover
                LOOP
                    UPDATE pg_temp.tmp_order_coupon_items
                    SET allocated_coupon_discount = allocated_coupon_discount + 1
                    WHERE product_id = v_alloc_row.product_id;
                END LOOP;
            END IF;
        END IF;

        v_coupon_id := v_coupon.id;
        v_coupon_code_snapshot := v_coupon.code;
        v_coupon_title := v_coupon.title;
        v_coupon_scope := v_coupon.scope;
        v_coupon_funded_by := v_coupon.funded_by;
        v_coupon_shop_id := v_coupon.shop_id;

        v_order_coupon_snapshot := jsonb_build_object(
            'couponId', v_coupon_id,
            'code', v_coupon_code_snapshot,
            'title', v_coupon_title,
            'scope', v_coupon_scope,
            'fundedBy', v_coupon_funded_by,
            'shopId', v_coupon_shop_id,
            'shopName', v_coupon_shop_name,
            'discountType', v_coupon.discount_type,
            'discountValue', v_coupon.discount_value,
            'minOrderValue', v_coupon.min_order_value,
            'maxDiscountAmount', v_coupon.max_discount_amount,
            'firstOrderOnly', v_coupon.first_order_only,
            'isUserSpecific', v_coupon.is_user_specific,
            'eligibleSubtotal', v_eligible_subtotal,
            'discountAmount', v_coupon_discount_total,
            'appliedAt', v_now
        );
    END IF;

    v_discount_total := v_product_discount_total + v_coupon_discount_total;
    v_grand_total := v_subtotal - v_discount_total + v_shipping_total + v_tax_total;
    v_order_number := 'ORD-' || TO_CHAR(v_now, 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    -- 5. Insert Parent Order (with immutable coupon snapshot)
    INSERT INTO public.orders (
        order_number, user_id, status, payment_status, payment_method, currency,
        subtotal, product_discount_total, coupon_discount_total, discount_total,
        coupon_id, coupon_code_snapshot, coupon_snapshot,
        shipping_total, tax_total, grand_total,
        shipping_address_id, shipping_address_snapshot, customer_name, customer_phone,
        buyer_gstin, buyer_business_name, place_of_supply_state, place_of_supply_code,
        notes, idempotency_key, idempotency_hash
    ) VALUES (
        v_order_number, p_user_id, v_initial_order_status, 'unpaid', v_payment_method, 'INR',
        v_subtotal, v_product_discount_total, v_coupon_discount_total, v_discount_total,
        v_coupon_id,
        v_coupon_code_snapshot,
        v_order_coupon_snapshot,
        v_shipping_total, v_tax_total, v_grand_total,
        v_address.id, v_address_snapshot, v_customer_name, v_customer_phone,
        v_buyer_gstin, v_buyer_business_name, v_pos_state, v_pos_code,
        p_notes, p_idempotency_key, p_idempotency_hash
    ) RETURNING id INTO v_order_id;

    -- 5B. Record coupon redemption & increment usage_count atomically
    IF v_coupon_id IS NOT NULL THEN
        UPDATE public.coupons
        SET usage_count = usage_count + 1,
            updated_at = v_now
        WHERE id = v_coupon_id;

        INSERT INTO public.coupon_redemptions (
            coupon_id, order_id, user_id,
            coupon_code_snapshot, scope_snapshot, funded_by_snapshot, shop_id_snapshot,
            discount_type_snapshot, discount_value_snapshot,
            eligible_subtotal_amount, discount_amount,
            status, reserved_at, redeemed_at
        ) VALUES (
            v_coupon_id, v_order_id, p_user_id,
            v_coupon_code_snapshot, v_coupon_scope, v_coupon_funded_by, v_coupon_shop_id,
            v_coupon.discount_type, v_coupon.discount_value,
            v_eligible_subtotal, v_coupon_discount_total,
            CASE WHEN v_payment_method = 'cod' THEN 'redeemed' ELSE 'reserved' END,
            v_now,
            CASE WHEN v_payment_method = 'cod' THEN v_now ELSE NULL END
        );
    END IF;

    -- 6. Insert Parent Order Status History
    INSERT INTO public.order_status_history (
        order_id, previous_status, new_status, changed_by, reason
    ) VALUES (
        v_order_id, NULL, v_initial_order_status, p_user_id, v_order_history_reason
    );

    -- 7. Create Seller Sub-Orders, Order Items (post-coupon GST Snapshots) & Apply Inventory Reserve/Deduct
    FOR v_seller_shop IN
        SELECT DISTINCT
            t.shop_id,
            s.name AS shop_name,
            s.legal_name,
            s.gstin,
            s.gst_registration_type,
            s.pan,
            s.state,
            s.state_code,
            s.registered_address,
            s.location,
            s.owner_id AS seller_id
        FROM pg_temp.tmp_order_coupon_items t
        JOIN public.shops s ON s.id = t.shop_id
        ORDER BY t.shop_id ASC
    LOOP
        v_seller_tax_total := 0;
        v_seller_taxable_sum := 0;
        v_seller_cgst_sum := 0;
        v_seller_sgst_sum := 0;
        v_seller_igst_sum := 0;

        v_seller_reg_type := COALESCE(v_seller_shop.gst_registration_type, 'unregistered');
        v_seller_state_code := COALESCE(
            v_seller_shop.state_code,
            CASE WHEN v_seller_shop.gstin IS NOT NULL THEN SUBSTRING(UPPER(TRIM(v_seller_shop.gstin)) FROM 1 FOR 2) ELSE NULL END,
            public._resolve_indian_state_code(COALESCE(v_seller_shop.state, v_seller_shop.location))
        );
        v_is_inter_state := (
            v_seller_state_code IS NOT NULL
            AND v_pos_code IS NOT NULL
            AND v_seller_state_code <> v_pos_code
        );

        SELECT
            COALESCE(SUM(unit_price * quantity), 0)::BIGINT,
            COALESCE(SUM(product_discount), 0)::BIGINT,
            COALESCE(SUM(allocated_coupon_discount), 0)::BIGINT
        INTO v_seller_subtotal, v_seller_product_discount, v_seller_coupon_discount
        FROM pg_temp.tmp_order_coupon_items
        WHERE shop_id = v_seller_shop.shop_id;

        v_seller_discount := v_seller_product_discount + v_seller_coupon_discount;

        IF v_coupon_id IS NOT NULL AND v_seller_coupon_discount > 0 THEN
            IF v_coupon_funded_by = 'platform' THEN
                v_seller_platform_subsidy := v_seller_coupon_discount;
                v_seller_absorbed_discount := 0;
            ELSE
                v_seller_platform_subsidy := 0;
                v_seller_absorbed_discount := v_seller_coupon_discount;
            END IF;

            v_seller_coupon_snapshot := jsonb_build_object(
                'couponId', v_coupon_id,
                'code', v_coupon_code_snapshot,
                'title', v_coupon_title,
                'scope', v_coupon_scope,
                'fundedBy', v_coupon_funded_by,
                'couponDiscountAllocated', v_seller_coupon_discount,
                'platformSubsidy', v_seller_platform_subsidy,
                'sellerAbsorbedDiscount', v_seller_absorbed_discount
            );
        ELSE
            v_seller_platform_subsidy := 0;
            v_seller_absorbed_discount := 0;
            v_seller_coupon_snapshot := NULL;
        END IF;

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
            seller_legal_name_snapshot, seller_gstin_snapshot, seller_pan_snapshot,
            seller_state_snapshot, seller_state_code_snapshot, seller_address_snapshot,
            seller_registration_type_snapshot,
            status, currency,
            subtotal, product_discount_total, coupon_discount_total, discount_total,
            platform_coupon_subsidy, seller_coupon_discount, coupon_snapshot,
            shipping_total, tax_total, total_amount
        ) VALUES (
            v_seller_order_number, v_order_id, v_seller_shop.shop_id, v_seller_shop.seller_id,
            v_seller_shop.shop_name,
            COALESCE(NULLIF(TRIM(v_seller_shop.legal_name), ''), v_seller_shop.shop_name),
            v_seller_shop.gstin, v_seller_shop.pan,
            COALESCE(v_seller_shop.state, v_seller_shop.location), v_seller_state_code,
            COALESCE(v_seller_shop.registered_address, v_seller_shop.location),
            v_seller_reg_type,
            v_initial_seller_status, 'INR',
            v_seller_subtotal, v_seller_product_discount, v_seller_coupon_discount, v_seller_discount,
            v_seller_platform_subsidy, v_seller_absorbed_discount, v_seller_coupon_snapshot,
            v_seller_shipping, 0, v_seller_total
        ) RETURNING id INTO v_seller_order_id;

        INSERT INTO public.order_status_history (
            seller_order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            v_seller_order_id, NULL, v_initial_seller_status, p_user_id, v_seller_history_reason
        );

        FOR v_item_row IN
            SELECT *
            FROM pg_temp.tmp_order_coupon_items
            WHERE shop_id = v_seller_shop.shop_id
            ORDER BY product_id ASC
        LOOP
            v_item_unit_price := v_item_row.unit_price;
            v_item_product_discount := v_item_row.product_discount;
            v_item_coupon_discount := v_item_row.allocated_coupon_discount;
            v_item_discount := v_item_product_discount + v_item_coupon_discount;

            v_item_net_amount := ((v_item_unit_price * v_item_row.quantity) - v_item_discount)::NUMERIC(14,2);
            v_item_gst_rate := CASE
                WHEN v_seller_reg_type = 'regular' AND v_item_row.tax_category = 'taxable'
                THEN v_item_row.gst_rate
                ELSE 0
            END;

            IF v_item_gst_rate > 0 THEN
                v_item_taxable := ROUND(v_item_net_amount / (1 + (v_item_gst_rate / 100.0)), 2);
                v_item_gst_total := ROUND(v_item_net_amount - v_item_taxable, 2);
                IF v_is_inter_state THEN
                    v_item_igst := v_item_gst_total;
                    v_item_cgst := 0;
                    v_item_sgst := 0;
                ELSE
                    v_item_cgst := ROUND(v_item_gst_total / 2.0, 2);
                    v_item_sgst := ROUND(v_item_gst_total - v_item_cgst, 2);
                    v_item_igst := 0;
                END IF;
            ELSE
                v_item_taxable := v_item_net_amount;
                v_item_cgst := 0;
                v_item_sgst := 0;
                v_item_igst := 0;
            END IF;

            v_item_added_tax := 0;
            v_item_line_total := (v_item_unit_price * v_item_row.quantity) - v_item_discount + v_item_added_tax;

            v_seller_taxable_sum := v_seller_taxable_sum + v_item_taxable;
            v_seller_cgst_sum := v_seller_cgst_sum + v_item_cgst;
            v_seller_sgst_sum := v_seller_sgst_sum + v_item_sgst;
            v_seller_igst_sum := v_seller_igst_sum + v_item_igst;

            INSERT INTO public.order_items (
                seller_order_id, product_id, product_name, product_sku, product_image_url,
                selected_variant, unit_price, quantity,
                product_discount_amount, coupon_discount_amount, discount_amount,
                tax_amount, line_total, currency,
                hsn_code_snapshot, gst_rate_snapshot, tax_category_snapshot, is_tax_inclusive_snapshot,
                taxable_amount, cgst_amount, sgst_amount, igst_amount
            ) VALUES (
                v_seller_order_id, v_item_row.product_id, v_item_row.product_name, v_item_row.product_sku, v_item_row.product_image_url,
                jsonb_build_object('color', v_item_row.color, 'size', v_item_row.size),
                v_item_unit_price, v_item_row.quantity,
                v_item_product_discount, v_item_coupon_discount, v_item_discount,
                v_item_added_tax, v_item_line_total, 'INR',
                v_item_row.hsn_code, v_item_gst_rate, v_item_row.tax_category, v_item_row.is_tax_inclusive,
                v_item_taxable, v_item_cgst, v_item_sgst, v_item_igst
            );

            IF v_item_row.track_inventory = TRUE THEN
                v_qty_before := v_item_row.current_qty;
                v_res_before := v_item_row.current_res;

                IF v_payment_method = 'cod' THEN
                    v_qty_after := v_qty_before - v_item_row.quantity;
                    v_res_after := v_res_before;

                    UPDATE public.products
                    SET quantity = v_qty_after,
                        updated_at = v_now
                    WHERE id = v_item_row.product_id;

                    PERFORM public._append_inventory_movement(
                        v_item_row.product_id,
                        v_seller_shop.shop_id,
                        'deduct',
                        'cod_order_placed',
                        -v_item_row.quantity,
                        0,
                        v_qty_before,
                        v_qty_after,
                        v_res_before,
                        v_res_after,
                        'order',
                        v_order_id::TEXT,
                        p_user_id,
                        'user',
                        'order:' || v_order_id::TEXT || ':deduct:' || v_item_row.product_id::TEXT,
                        'COD order placed: immediate stock deduction',
                        jsonb_build_object('orderNumber', v_order_number, 'sellerOrderId', v_seller_order_id)
                    );
                ELSE
                    v_qty_after := v_qty_before;
                    v_res_after := v_res_before + v_item_row.quantity;

                    UPDATE public.products
                    SET reserved_quantity = v_res_after,
                        updated_at = v_now
                    WHERE id = v_item_row.product_id;

                    INSERT INTO public.inventory_reservations (
                        order_id, seller_order_id, product_id, shop_id, quantity, status, expires_at
                    ) VALUES (
                        v_order_id, v_seller_order_id, v_item_row.product_id, v_seller_shop.shop_id,
                        v_item_row.quantity, 'active', v_expires_at
                    )
                    ON CONFLICT (order_id, product_id) DO NOTHING;

                    PERFORM public._append_inventory_movement(
                        v_item_row.product_id,
                        v_seller_shop.shop_id,
                        'reserve',
                        'online_checkout_initiated',
                        0,
                        v_item_row.quantity,
                        v_qty_before,
                        v_qty_after,
                        v_res_before,
                        v_res_after,
                        'order',
                        v_order_id::TEXT,
                        p_user_id,
                        'user',
                        'order:' || v_order_id::TEXT || ':reserve:' || v_item_row.product_id::TEXT,
                        'Online order initiated: stock reserved until ' || v_expires_at::TEXT,
                        jsonb_build_object('orderNumber', v_order_number, 'sellerOrderId', v_seller_order_id, 'expiresAt', v_expires_at)
                    );
                END IF;
            END IF;
        END LOOP;

        UPDATE public.seller_orders
        SET taxable_amount = v_seller_taxable_sum,
            cgst_amount = v_seller_cgst_sum,
            sgst_amount = v_seller_sgst_sum,
            igst_amount = v_seller_igst_sum
        WHERE id = v_seller_order_id;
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
        'productDiscountTotal', o.product_discount_total,
        'couponDiscountTotal', o.coupon_discount_total,
        'discountTotal', o.discount_total,
        'couponCodeSnapshot', o.coupon_code_snapshot,
        'couponSnapshot', o.coupon_snapshot,
        'shippingTotal', o.shipping_total,
        'taxTotal', o.tax_total,
        'grandTotal', o.grand_total,
        'placeOfSupplyState', o.place_of_supply_state,
        'placeOfSupplyCode', o.place_of_supply_code,
        'buyerGstin', o.buyer_gstin,
        'createdAt', o.created_at,
        'isIdempotentReplay', false
    ) INTO v_final_order
    FROM public.orders o
    WHERE o.id = v_order_id;

    RETURN v_final_order;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) TO service_role;

-- ============================================================================
-- 4. DEFERRED COUPON REDEMPTION LIFECYCLE TRIGGER ON orders.status
-- ============================================================================
CREATE OR REPLACE FUNCTION public._sync_order_coupon_redemption_on_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_red RECORD;
    v_coupon RECORD;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_red
    FROM public.coupon_redemptions
    WHERE order_id = NEW.id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    -- Release coupon slot if payment failed or full order cancelled
    IF NEW.status IN ('payment_failed', 'cancelled') THEN
        IF v_red.status IN ('reserved', 'redeemed') THEN
            SELECT * INTO v_coupon
            FROM public.coupons
            WHERE id = v_red.coupon_id
            FOR UPDATE;

            UPDATE public.coupon_redemptions
            SET status = 'released',
                released_at = v_now,
                release_reason = CASE
                    WHEN NEW.status = 'payment_failed' THEN 'payment_failed'
                    ELSE 'order_cancelled'
                END,
                updated_at = v_now
            WHERE id = v_red.id;

            IF FOUND THEN
                UPDATE public.coupons
                SET usage_count = GREATEST(0, usage_count - 1),
                    updated_at = v_now
                WHERE id = v_red.coupon_id;
            END IF;
        END IF;

    -- Confirm (or recover from payment_failed) when order transitions to placed
    ELSIF NEW.status = 'placed' AND OLD.status IN ('pending_payment', 'payment_failed') THEN
        IF v_red.status = 'reserved' THEN
            UPDATE public.coupon_redemptions
            SET status = 'redeemed',
                redeemed_at = COALESCE(redeemed_at, v_now),
                updated_at = v_now
            WHERE id = v_red.id;
        ELSIF v_red.status = 'released' THEN
            SELECT * INTO v_coupon
            FROM public.coupons
            WHERE id = v_red.coupon_id
            FOR UPDATE;

            UPDATE public.coupon_redemptions
            SET status = 'redeemed',
                redeemed_at = COALESCE(redeemed_at, v_now),
                released_at = NULL,
                release_reason = NULL,
                updated_at = v_now
            WHERE id = v_red.id;

            IF FOUND THEN
                UPDATE public.coupons
                SET usage_count = usage_count + 1,
                    updated_at = v_now
                WHERE id = v_red.coupon_id;
            END IF;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_sync_coupon_redemption ON public.orders;
CREATE CONSTRAINT TRIGGER trg_orders_sync_coupon_redemption
    AFTER UPDATE OF status ON public.orders
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public._sync_order_coupon_redemption_on_status();

-- ============================================================================
-- 5. UPGRADE record_seller_order_sale_atomic (PLATFORM COUPON SUBSIDY)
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
        v_subsidy := COALESCE(v_so.platform_coupon_subsidy, 0)::NUMERIC(14,2);
        v_gross_for_seller := v_so.total_amount::NUMERIC + v_subsidy;
        v_comm_bps := COALESCE(v_so.commission_rate_bps, v_shop.commission_rate_bps, 1000);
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
        RETURNING (available_balance + pending_balance) INTO v_new_total_bal;

        INSERT INTO public.seller_ledger_entries (
            shop_id, seller_id, order_id, seller_order_id, entry_type,
            gross_amount, commission_amount, net_amount, balance_after,
            currency, idempotency_key, notes, created_by
        ) VALUES (
            v_so.shop_id, v_so.seller_id, v_so.order_id, v_so.id, 'order_credit',
            v_gross_for_seller, v_comm_amt, v_net_amt, v_new_total_bal,
            COALESCE(v_so.currency, 'INR'), v_credit_key,
            'Seller order sale credit (commission ' || v_comm_bps || ' bps' ||
            CASE WHEN v_subsidy > 0 THEN '; incl. INR ' || v_subsidy || ' platform coupon subsidy' ELSE '' END || ')',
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
