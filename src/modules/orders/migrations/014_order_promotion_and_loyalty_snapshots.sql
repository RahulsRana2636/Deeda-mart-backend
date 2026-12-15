-- ============================================================================
-- DEEDA-MART: PHASE 11 PART 2 - PROMOTION & LOYALTY ORDER SNAPSHOTS + RPCS
-- Migration: 014_order_promotion_and_loyalty_snapshots.sql
--
-- Features:
--   1. Extends `orders`, `seller_orders`, and `order_items` with immutable
--      promotion & loyalty discount snapshot columns + `public.order_promotions`.
--   2. Immutability triggers protecting all order, seller_order, order_item,
--      and order_promotions discount snapshots.
--   3. Upgrades `create_order_atomic` with deterministic 5-tier discount waterfall:
--      Tier 0: Product catalog discount (`products.discount_price`)
--      Tier 1: Best item-level auto promo (`flash_sale`, `product_offer`, `bulk_discount`)
--      Tier 2: Campaign/shop promo (`shop_promotion`, `festival_campaign`)
--      Tier 3: Coupon code (`coupons`, post-promo subtotal)
--      Tier 4: Loyalty points redemption (post-coupon cap)
--      + Post-all-discounts GST, largest-remainder allocation, & pending earn.
--   4. DEFERRABLE INITIALLY DEFERRED lifecycle triggers on `orders.status` and
--      `seller_orders.status` to:
--      - Release flash sale stock & refund redeemed loyalty points on fail/cancel
--      - Credit pending loyalty points & unlock referral rewards on delivery
--   5. Upgrades `record_seller_order_sale_atomic` to include platform promo &
--      loyalty subsidies in seller earnings.
-- ============================================================================

-- Drop old immutability triggers before altering/backfilling
DROP TRIGGER IF EXISTS trg_orders_coupon_snapshot_immutable ON public.orders;
DROP TRIGGER IF EXISTS trg_seller_orders_coupon_snapshot_immutable ON public.seller_orders;
DROP TRIGGER IF EXISTS trg_order_items_discount_snapshot_immutable ON public.order_items;

-- ============================================================================
-- 1. EXTEND ORDERS, SELLER_ORDERS & ORDER_ITEMS + CREATE ORDER_PROMOTIONS
-- ============================================================================
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS promotion_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (promotion_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS loyalty_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (loyalty_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS loyalty_points_redeemed BIGINT NOT NULL DEFAULT 0 CHECK (loyalty_points_redeemed >= 0),
    ADD COLUMN IF NOT EXISTS loyalty_points_earned BIGINT NOT NULL DEFAULT 0 CHECK (loyalty_points_earned >= 0),
    ADD COLUMN IF NOT EXISTS promotion_snapshot JSONB NULL,
    ADD COLUMN IF NOT EXISTS loyalty_snapshot JSONB NULL;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS chk_orders_discount_breakdown;
ALTER TABLE public.orders
    ADD CONSTRAINT chk_orders_discount_breakdown
    CHECK (discount_total = product_discount_total + promotion_discount_total + coupon_discount_total + loyalty_discount_total);

ALTER TABLE public.seller_orders
    ADD COLUMN IF NOT EXISTS promotion_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (promotion_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS loyalty_discount_total BIGINT NOT NULL DEFAULT 0 CHECK (loyalty_discount_total >= 0),
    ADD COLUMN IF NOT EXISTS platform_promo_subsidy BIGINT NOT NULL DEFAULT 0 CHECK (platform_promo_subsidy >= 0),
    ADD COLUMN IF NOT EXISTS seller_promo_discount BIGINT NOT NULL DEFAULT 0 CHECK (seller_promo_discount >= 0),
    ADD COLUMN IF NOT EXISTS platform_loyalty_subsidy BIGINT NOT NULL DEFAULT 0 CHECK (platform_loyalty_subsidy >= 0),
    ADD COLUMN IF NOT EXISTS promotion_snapshot JSONB NULL,
    ADD COLUMN IF NOT EXISTS loyalty_snapshot JSONB NULL;

ALTER TABLE public.seller_orders DROP CONSTRAINT IF EXISTS chk_seller_orders_discount_breakdown;
ALTER TABLE public.seller_orders
    ADD CONSTRAINT chk_seller_orders_discount_breakdown
    CHECK (discount_total = product_discount_total + promotion_discount_total + coupon_discount_total + loyalty_discount_total);

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS promotion_discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (promotion_discount_amount >= 0),
    ADD COLUMN IF NOT EXISTS loyalty_discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (loyalty_discount_amount >= 0),
    ADD COLUMN IF NOT EXISTS promotion_breakdown_snapshot JSONB NULL;

ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS chk_order_items_discount_breakdown;
ALTER TABLE public.order_items
    ADD CONSTRAINT chk_order_items_discount_breakdown
    CHECK (discount_amount = product_discount_amount + promotion_discount_amount + coupon_discount_amount + loyalty_discount_amount);

CREATE TABLE IF NOT EXISTS public.order_promotions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    promotion_id UUID NULL REFERENCES public.promotions(id) ON DELETE SET NULL,
    promo_type_snapshot TEXT NOT NULL,
    title_snapshot TEXT NOT NULL,
    scope_snapshot TEXT NOT NULL CHECK (scope_snapshot IN ('platform', 'shop')),
    funded_by_snapshot TEXT NOT NULL CHECK (funded_by_snapshot IN ('platform', 'seller')),
    shop_id_snapshot UUID NULL,
    discount_type_snapshot TEXT NOT NULL,
    rule_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    eligible_subtotal BIGINT NOT NULL DEFAULT 0 CHECK (eligible_subtotal >= 0),
    discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_promotions_order
    ON public.order_promotions (order_id);

CREATE INDEX IF NOT EXISTS idx_order_promotions_promotion
    ON public.order_promotions (promotion_id)
    WHERE promotion_id IS NOT NULL;

ALTER TABLE public.order_promotions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_promotions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.order_promotions TO service_role;

-- ============================================================================
-- 2. IMMUTABILITY TRIGGERS FOR ALL DISCOUNT SNAPSHOTS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_order_coupon_snapshot_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.coupon_id IS DISTINCT FROM OLD.coupon_id OR
       NEW.coupon_code_snapshot IS DISTINCT FROM OLD.coupon_code_snapshot OR
       NEW.coupon_discount_total IS DISTINCT FROM OLD.coupon_discount_total OR
       NEW.product_discount_total IS DISTINCT FROM OLD.product_discount_total OR
       NEW.promotion_discount_total IS DISTINCT FROM OLD.promotion_discount_total OR
       NEW.loyalty_discount_total IS DISTINCT FROM OLD.loyalty_discount_total OR
       NEW.loyalty_points_redeemed IS DISTINCT FROM OLD.loyalty_points_redeemed OR
       NEW.loyalty_points_earned IS DISTINCT FROM OLD.loyalty_points_earned OR
       NEW.discount_total IS DISTINCT FROM OLD.discount_total OR
       NEW.coupon_snapshot IS DISTINCT FROM OLD.coupon_snapshot OR
       NEW.promotion_snapshot IS DISTINCT FROM OLD.promotion_snapshot OR
       NEW.loyalty_snapshot IS DISTINCT FROM OLD.loyalty_snapshot THEN
        RAISE EXCEPTION 'Order discount snapshots are immutable and cannot be modified after order creation.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_orders_coupon_snapshot_immutable
    BEFORE UPDATE ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.enforce_order_coupon_snapshot_immutability();

CREATE OR REPLACE FUNCTION public.enforce_seller_order_coupon_snapshot_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.coupon_discount_total IS DISTINCT FROM OLD.coupon_discount_total OR
       NEW.product_discount_total IS DISTINCT FROM OLD.product_discount_total OR
       NEW.promotion_discount_total IS DISTINCT FROM OLD.promotion_discount_total OR
       NEW.loyalty_discount_total IS DISTINCT FROM OLD.loyalty_discount_total OR
       NEW.discount_total IS DISTINCT FROM OLD.discount_total OR
       NEW.platform_coupon_subsidy IS DISTINCT FROM OLD.platform_coupon_subsidy OR
       NEW.seller_coupon_discount IS DISTINCT FROM OLD.seller_coupon_discount OR
       NEW.platform_promo_subsidy IS DISTINCT FROM OLD.platform_promo_subsidy OR
       NEW.seller_promo_discount IS DISTINCT FROM OLD.seller_promo_discount OR
       NEW.platform_loyalty_subsidy IS DISTINCT FROM OLD.platform_loyalty_subsidy OR
       NEW.coupon_snapshot IS DISTINCT FROM OLD.coupon_snapshot OR
       NEW.promotion_snapshot IS DISTINCT FROM OLD.promotion_snapshot OR
       NEW.loyalty_snapshot IS DISTINCT FROM OLD.loyalty_snapshot THEN
        RAISE EXCEPTION 'Seller order discount snapshots are immutable and cannot be modified after order creation.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_seller_orders_coupon_snapshot_immutable
    BEFORE UPDATE ON public.seller_orders
    FOR EACH ROW EXECUTE FUNCTION public.enforce_seller_order_coupon_snapshot_immutability();

CREATE OR REPLACE FUNCTION public.enforce_order_item_discount_snapshot_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.unit_price IS DISTINCT FROM OLD.unit_price OR
       NEW.quantity IS DISTINCT FROM OLD.quantity OR
       NEW.product_discount_amount IS DISTINCT FROM OLD.product_discount_amount OR
       NEW.promotion_discount_amount IS DISTINCT FROM OLD.promotion_discount_amount OR
       NEW.coupon_discount_amount IS DISTINCT FROM OLD.coupon_discount_amount OR
       NEW.loyalty_discount_amount IS DISTINCT FROM OLD.loyalty_discount_amount OR
       NEW.discount_amount IS DISTINCT FROM OLD.discount_amount OR
       NEW.promotion_breakdown_snapshot IS DISTINCT FROM OLD.promotion_breakdown_snapshot OR
       NEW.line_total IS DISTINCT FROM OLD.line_total THEN
        RAISE EXCEPTION 'Order item pricing and discount snapshots are immutable.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_order_items_discount_snapshot_immutable
    BEFORE UPDATE ON public.order_items
    FOR EACH ROW EXECUTE FUNCTION public.enforce_order_item_discount_snapshot_immutability();

CREATE OR REPLACE FUNCTION public.enforce_order_promotions_immutability()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'ORDER_PROMOTIONS_IMMUTABLE: Order promotion snapshots cannot be modified after order creation.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_order_promotions_immutable ON public.order_promotions;
CREATE TRIGGER trg_order_promotions_immutable
    BEFORE UPDATE ON public.order_promotions
    FOR EACH ROW EXECUTE FUNCTION public.enforce_order_promotions_immutability();

-- ============================================================================
-- 3. UPGRADE create_order_atomic WITH PROMOTIONS, COUPONS & LOYALTY WATERFALL
-- ============================================================================
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, BIGINT);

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
    p_coupon_code TEXT DEFAULT NULL,
    p_redeem_loyalty_points BOOLEAN DEFAULT FALSE,
    p_loyalty_points_requested BIGINT DEFAULT NULL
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

    -- Tier 1 & Tier 2 Promotion state
    v_item_cursor RECORD;
    v_cand_promo RECORD;
    v_best_t1_id UUID;
    v_best_t1_type TEXT;
    v_best_t1_title TEXT;
    v_best_t1_scope TEXT;
    v_best_t1_funded_by TEXT;
    v_best_t1_shop_id UUID;
    v_best_t1_disc_type TEXT;
    v_best_t1_disc BIGINT;
    v_best_t1_priority INTEGER;
    v_best_t1_allow_coupon BOOLEAN;
    v_best_t1_has_pp BOOLEAN;
    v_best_t1_has_flash_cap BOOLEAN;
    v_best_t1_rule JSONB;

    v_cand_disc BIGINT;
    v_cand_rule JSONB;
    v_eff_disc_type TEXT;
    v_eff_disc_val NUMERIC(12,2);
    v_pp_row public.promotion_products%ROWTYPE;
    v_pp_found BOOLEAN := FALSE;
    v_bulk_tier public.promotion_bulk_tiers%ROWTYPE;
    v_user_promo_qty INTEGER;
    v_bogo_group INTEGER;
    v_bogo_free_units INTEGER;

    v_shop_promo_loop RECORD;
    v_best_sp public.promotions%ROWTYPE;
    v_best_sp_found BOOLEAN := FALSE;
    v_sp_eligible_sub BIGINT;
    v_sp_disc BIGINT;
    v_sp_alloc_sum BIGINT;
    v_sp_leftover BIGINT;
    v_sp_alloc_row RECORD;

    v_fest RECORD;
    v_best_fest public.promotions%ROWTYPE;
    v_best_fest_found BOOLEAN := FALSE;
    v_best_fest_disc BIGINT := 0;
    v_best_fest_sub BIGINT := 0;
    v_fest_eligible_sub BIGINT;
    v_fest_disc BIGINT;
    v_fest_alloc_sum BIGINT;
    v_fest_leftover BIGINT;
    v_fest_alloc_row RECORD;

    v_promo_discount_total BIGINT := 0;
    v_order_promotion_snapshot JSONB := '[]'::jsonb;
    v_seller_promotion_snapshot JSONB := '[]'::jsonb;
    v_promo_agg RECORD;

    -- Coupon evaluation state (Tier 3)
    v_coupon_code TEXT;
    v_coupon public.coupons%ROWTYPE;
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
    v_coupon_eligible_count INTEGER := 0;
    v_eligible_subtotal BIGINT := 0;
    v_raw_coupon_discount BIGINT := 0;
    v_coupon_discount_total BIGINT := 0;
    v_allocated_sum BIGINT := 0;
    v_leftover BIGINT := 0;
    v_alloc_row RECORD;
    v_order_coupon_snapshot JSONB := NULL;
    v_seller_coupon_snapshot JSONB := NULL;

    -- Loyalty evaluation state (Tier 4)
    v_loyalty_settings public.loyalty_program_settings%ROWTYPE;
    v_loyalty_acc public.loyalty_accounts;
    v_post_coupon_payable BIGINT := 0;
    v_max_loyalty_inr BIGINT := 0;
    v_max_loyalty_pts BIGINT := 0;
    v_points_to_redeem BIGINT := 0;
    v_loyalty_discount_total BIGINT := 0;
    v_loyalty_alloc_sum BIGINT := 0;
    v_loyalty_leftover BIGINT := 0;
    v_loyalty_alloc_row RECORD;
    v_loyalty_points_earned BIGINT := 0;
    v_order_loyalty_snapshot JSONB := NULL;
    v_seller_loyalty_snapshot JSONB := NULL;
    v_new_available_pts BIGINT;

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
    v_seller_promo_discount BIGINT;
    v_seller_platform_promo_subsidy BIGINT;
    v_seller_absorbed_promo_discount BIGINT;
    v_seller_coupon_discount BIGINT;
    v_seller_loyalty_discount BIGINT;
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
    v_item_promo_discount BIGINT;
    v_item_coupon_discount BIGINT;
    v_item_loyalty_discount BIGINT;
    v_item_discount BIGINT;
    v_item_net_amount NUMERIC(14,2);
    v_item_gst_rate NUMERIC(5,2);
    v_item_taxable NUMERIC(14,2);
    v_item_gst_total NUMERIC(14,2);
    v_item_cgst NUMERIC(14,2);
    v_item_sgst NUMERIC(14,2);
    v_item_igst NUMERIC(14,2);
    v_item_added_tax BIGINT;
    v_item_promo_breakdown JSONB;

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
        'promotionDiscountTotal', o.promotion_discount_total,
        'couponDiscountTotal', o.coupon_discount_total,
        'loyaltyDiscountTotal', o.loyalty_discount_total,
        'loyaltyPointsRedeemed', o.loyalty_points_redeemed,
        'loyaltyPointsEarned', o.loyalty_points_earned,
        'couponCodeSnapshot', o.coupon_code_snapshot,
        'couponSnapshot', o.coupon_snapshot,
        'promotionSnapshot', o.promotion_snapshot,
        'loyaltySnapshot', o.loyalty_snapshot,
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

    -- Staging temp tables for deterministic pricing & allocation
    CREATE TEMP TABLE IF NOT EXISTS tmp_order_promo_items (
        product_id UUID NOT NULL,
        shop_id UUID NOT NULL,
        category TEXT,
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
        base_selling_subtotal BIGINT NOT NULL,

        -- Tier 1 item promo
        tier1_promo_id UUID NULL,
        tier1_promo_type TEXT NULL,
        tier1_title TEXT NULL,
        tier1_funded_by TEXT NULL,
        tier1_discount BIGINT NOT NULL DEFAULT 0,
        tier1_allow_coupon BOOLEAN NOT NULL DEFAULT TRUE,
        tier1_rule JSONB NULL,

        -- Tier 2 shop/festival promo
        tier2_shop_promo_id UUID NULL,
        tier2_shop_discount BIGINT NOT NULL DEFAULT 0,
        tier2_fest_promo_id UUID NULL,
        tier2_fest_discount BIGINT NOT NULL DEFAULT 0,
        tier2_allow_coupon BOOLEAN NOT NULL DEFAULT TRUE,
        tier2_remainder NUMERIC(20,8) NOT NULL DEFAULT 0,
        tier2_eligible BOOLEAN NOT NULL DEFAULT FALSE,

        -- Combined promo sums
        promo_discount BIGINT NOT NULL DEFAULT 0,
        platform_promo_discount BIGINT NOT NULL DEFAULT 0,
        seller_promo_discount BIGINT NOT NULL DEFAULT 0,
        post_promo_subtotal BIGINT NOT NULL DEFAULT 0,

        -- Tier 3 coupon
        is_coupon_allowed BOOLEAN NOT NULL DEFAULT TRUE,
        is_coupon_eligible BOOLEAN NOT NULL DEFAULT FALSE,
        allocated_coupon_discount BIGINT NOT NULL DEFAULT 0,
        coupon_remainder NUMERIC(20,8) NOT NULL DEFAULT 0,
        post_coupon_subtotal BIGINT NOT NULL DEFAULT 0,

        -- Tier 4 loyalty
        allocated_loyalty_discount BIGINT NOT NULL DEFAULT 0,
        loyalty_remainder NUMERIC(20,8) NOT NULL DEFAULT 0
    ) ON COMMIT DROP;

    DELETE FROM pg_temp.tmp_order_promo_items WHERE product_id IS NOT NULL;

    CREATE TEMP TABLE IF NOT EXISTS tmp_order_applied_promos (
        promotion_id UUID NOT NULL,
        promo_type TEXT NOT NULL,
        title TEXT NOT NULL,
        scope TEXT NOT NULL,
        funded_by TEXT NOT NULL,
        shop_id UUID NULL,
        discount_type TEXT NOT NULL,
        rule_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        eligible_subtotal BIGINT NOT NULL DEFAULT 0,
        discount_amount BIGINT NOT NULL DEFAULT 0,
        product_id UUID NULL,
        quantity_applied INTEGER NOT NULL DEFAULT 0
    ) ON COMMIT DROP;

    DELETE FROM pg_temp.tmp_order_applied_promos WHERE promotion_id IS NOT NULL;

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

        v_subtotal := v_subtotal + (v_item_unit_price * v_cart_item.quantity);
        v_product_discount_total := v_product_discount_total + v_item_product_discount;

        INSERT INTO pg_temp.tmp_order_promo_items (
            product_id, shop_id, category, product_name, product_sku, product_image_url,
            color, size, quantity, current_qty, current_res, track_inventory,
            hsn_code, gst_rate, tax_category, is_tax_inclusive,
            unit_price, product_discount, base_selling_subtotal, post_promo_subtotal, post_coupon_subtotal
        ) VALUES (
            v_product.id, v_product.shop_id, v_product.category, v_product.name, v_product.sku, v_product.image_url,
            v_product.color, v_product.size, v_cart_item.quantity,
            COALESCE(v_product.quantity, 0), COALESCE(v_product.reserved_quantity, 0),
            COALESCE(v_product.track_inventory, TRUE),
            v_product.hsn_code, COALESCE(v_product.gst_rate, 0),
            COALESCE(v_product.tax_category, 'taxable'), COALESCE(v_product.is_tax_inclusive, TRUE),
            v_item_unit_price, v_item_product_discount,
            GREATEST(0, (v_item_unit_price * v_cart_item.quantity) - v_item_product_discount),
            GREATEST(0, (v_item_unit_price * v_cart_item.quantity) - v_item_product_discount),
            GREATEST(0, (v_item_unit_price * v_cart_item.quantity) - v_item_product_discount)
        );
    END LOOP;

    -- Lock candidate promotion_products rows in deterministic order (promotion_id ASC, product_id ASC)
    PERFORM 1
    FROM public.promotion_products pp
    JOIN public.promotions pr ON pr.id = pp.promotion_id
    WHERE pp.product_id IN (SELECT product_id FROM pg_temp.tmp_order_promo_items)
      AND pr.is_active = TRUE
      AND pr.starts_at <= v_now
      AND (pr.expires_at IS NULL OR pr.expires_at > v_now)
    ORDER BY pp.promotion_id ASC, pp.product_id ASC
    FOR UPDATE OF pp;

    -- Lock user row up-front for per-user promo/coupon/loyalty serialization
    PERFORM 1 FROM public.users u WHERE u.id = p_user_id FOR UPDATE;

    -- ========================================================================
    -- 4A-TIER 1: Best Item-Level Offer (flash_sale / product_offer / bulk_discount)
    -- ========================================================================
    FOR v_item_cursor IN
        SELECT * FROM pg_temp.tmp_order_promo_items ORDER BY product_id ASC
    LOOP
        v_best_t1_id := NULL;
        v_best_t1_disc := 0;
        v_best_t1_priority := 999999;
        v_best_t1_allow_coupon := TRUE;
        v_best_t1_has_pp := FALSE;
        v_best_t1_has_flash_cap := FALSE;
        v_best_t1_rule := NULL;

        FOR v_cand_promo IN
            SELECT pr.*
            FROM public.promotions pr
            WHERE pr.is_active = TRUE
              AND pr.starts_at <= v_now
              AND (pr.expires_at IS NULL OR pr.expires_at > v_now)
              AND pr.promo_type IN ('flash_sale', 'product_offer', 'bulk_discount')
              AND (pr.scope = 'platform' OR pr.shop_id = v_item_cursor.shop_id)
              AND (
                  pr.target_type = 'all'
                  OR (pr.target_type = 'products' AND EXISTS (
                      SELECT 1 FROM public.promotion_products pp
                      WHERE pp.promotion_id = pr.id AND pp.product_id = v_item_cursor.product_id
                  ))
                  OR (pr.target_type = 'categories' AND v_item_cursor.category IS NOT NULL AND EXISTS (
                      SELECT 1 FROM public.promotion_categories pc
                      WHERE pc.promotion_id = pr.id AND LOWER(pc.category_name) = LOWER(v_item_cursor.category)
                  ))
                  OR (pr.target_type = 'shops' AND EXISTS (
                      SELECT 1 FROM public.promotion_shops ps
                      WHERE ps.promotion_id = pr.id AND ps.shop_id = v_item_cursor.shop_id
                  ))
              )
            ORDER BY pr.priority ASC, pr.id ASC
        LOOP
            SELECT * INTO v_pp_row
            FROM public.promotion_products pp
            WHERE pp.promotion_id = v_cand_promo.id
              AND pp.product_id = v_item_cursor.product_id;
            v_pp_found := FOUND;

            -- Check flash stock limit if defined
            IF v_pp_found AND v_pp_row.flash_stock_limit IS NOT NULL THEN
                IF (v_pp_row.flash_stock_limit - v_pp_row.flash_sold_count) < v_item_cursor.quantity THEN
                    CONTINUE;
                END IF;
            END IF;

            -- Check max_qty_per_user if defined
            IF v_cand_promo.max_qty_per_user IS NOT NULL THEN
                SELECT COALESCE(SUM(quantity_applied), 0)::INTEGER
                INTO v_user_promo_qty
                FROM public.promotion_redemptions prd
                WHERE prd.promotion_id = v_cand_promo.id
                  AND prd.user_id = p_user_id
                  AND (prd.product_id IS NULL OR prd.product_id = v_item_cursor.product_id)
                  AND prd.status IN ('reserved', 'redeemed');

                IF (v_user_promo_qty + v_item_cursor.quantity) > v_cand_promo.max_qty_per_user THEN
                    CONTINUE;
                END IF;
            END IF;

            IF v_item_cursor.base_selling_subtotal < v_cand_promo.min_order_value THEN
                CONTINUE;
            END IF;

            v_cand_disc := 0;
            v_eff_disc_type := COALESCE(v_pp_row.override_discount_type, v_cand_promo.discount_type);
            v_eff_disc_val := COALESCE(v_pp_row.override_discount_value, v_cand_promo.discount_value);
            v_cand_rule := jsonb_build_object('discountType', v_eff_disc_type);

            IF v_eff_disc_type = 'percentage' THEN
                v_cand_disc := ROUND((v_item_cursor.base_selling_subtotal::NUMERIC * v_eff_disc_val) / 100.0)::BIGINT;
                IF v_cand_promo.max_discount_amount IS NOT NULL THEN
                    v_cand_disc := LEAST(v_cand_disc, v_cand_promo.max_discount_amount);
                END IF;
                v_cand_rule := v_cand_rule || jsonb_build_object('discountValue', v_eff_disc_val, 'maxDiscountAmount', v_cand_promo.max_discount_amount);
            ELSIF v_eff_disc_type = 'fixed' THEN
                v_cand_disc := ROUND(v_eff_disc_val)::BIGINT * v_item_cursor.quantity;
                v_cand_rule := v_cand_rule || jsonb_build_object('discountValuePerUnit', v_eff_disc_val);
            ELSIF v_eff_disc_type = 'buy_x_get_y' THEN
                v_bogo_group := COALESCE(v_cand_promo.buy_quantity, 1) + COALESCE(v_cand_promo.get_quantity, 1);
                v_bogo_free_units := FLOOR(v_item_cursor.quantity::NUMERIC / v_bogo_group::NUMERIC)::INTEGER * COALESCE(v_cand_promo.get_quantity, 1);
                IF v_bogo_free_units > 0 THEN
                    v_cand_disc := ROUND((v_bogo_free_units::NUMERIC * (v_item_cursor.base_selling_subtotal::NUMERIC / v_item_cursor.quantity::NUMERIC)) * (COALESCE(v_cand_promo.get_discount_percent, 100) / 100.0))::BIGINT;
                END IF;
                v_cand_rule := v_cand_rule || jsonb_build_object(
                    'buyQuantity', v_cand_promo.buy_quantity,
                    'getQuantity', v_cand_promo.get_quantity,
                    'getDiscountPercent', COALESCE(v_cand_promo.get_discount_percent, 100),
                    'freeUnits', v_bogo_free_units
                );
            ELSIF v_eff_disc_type = 'tiered' THEN
                SELECT * INTO v_bulk_tier
                FROM public.promotion_bulk_tiers pbt
                WHERE pbt.promotion_id = v_cand_promo.id
                  AND pbt.min_quantity <= v_item_cursor.quantity
                ORDER BY pbt.min_quantity DESC
                LIMIT 1;

                IF FOUND THEN
                    IF v_bulk_tier.discount_type = 'percentage' THEN
                        v_cand_disc := ROUND((v_item_cursor.base_selling_subtotal::NUMERIC * v_bulk_tier.discount_value) / 100.0)::BIGINT;
                        IF v_cand_promo.max_discount_amount IS NOT NULL THEN
                            v_cand_disc := LEAST(v_cand_disc, v_cand_promo.max_discount_amount);
                        END IF;
                    ELSIF v_bulk_tier.discount_type = 'fixed_per_unit' THEN
                        v_cand_disc := ROUND(v_bulk_tier.discount_value)::BIGINT * v_item_cursor.quantity;
                    ELSE
                        v_cand_disc := ROUND(v_bulk_tier.discount_value)::BIGINT;
                    END IF;
                    v_cand_rule := v_cand_rule || jsonb_build_object(
                        'tierMinQty', v_bulk_tier.min_quantity,
                        'tierDiscountType', v_bulk_tier.discount_type,
                        'tierDiscountValue', v_bulk_tier.discount_value
                    );
                END IF;
            END IF;

            v_cand_disc := GREATEST(0, LEAST(v_cand_disc, v_item_cursor.base_selling_subtotal));

            IF v_cand_disc > v_best_t1_disc OR (v_cand_disc = v_best_t1_disc AND v_cand_disc > 0 AND v_cand_promo.priority < v_best_t1_priority) THEN
                v_best_t1_id := v_cand_promo.id;
                v_best_t1_type := v_cand_promo.promo_type;
                v_best_t1_title := v_cand_promo.title;
                v_best_t1_scope := v_cand_promo.scope;
                v_best_t1_funded_by := v_cand_promo.funded_by;
                v_best_t1_shop_id := v_cand_promo.shop_id;
                v_best_t1_disc_type := v_eff_disc_type;
                v_best_t1_disc := v_cand_disc;
                v_best_t1_priority := v_cand_promo.priority;
                v_best_t1_allow_coupon := v_cand_promo.allow_coupon_stacking;
                v_best_t1_has_pp := v_pp_found;
                v_best_t1_has_flash_cap := (v_pp_found AND v_pp_row.flash_stock_limit IS NOT NULL);
                v_best_t1_rule := v_cand_rule;
            END IF;
        END LOOP;

        IF v_best_t1_id IS NOT NULL AND v_best_t1_disc > 0 THEN
            IF v_best_t1_has_flash_cap THEN
                UPDATE public.promotion_products
                SET flash_sold_count = flash_sold_count + v_item_cursor.quantity,
                    updated_at = v_now
                WHERE promotion_id = v_best_t1_id
                  AND product_id = v_item_cursor.product_id
                  AND (flash_stock_limit IS NULL OR flash_sold_count + v_item_cursor.quantity <= flash_stock_limit);

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'FLASH_SALE_SOLD_OUT: Flash sale stock for "%" just sold out.', v_item_cursor.product_name;
                END IF;
            END IF;

            UPDATE pg_temp.tmp_order_promo_items
            SET tier1_promo_id = v_best_t1_id,
                tier1_promo_type = v_best_t1_type,
                tier1_title = v_best_t1_title,
                tier1_funded_by = v_best_t1_funded_by,
                tier1_discount = v_best_t1_disc,
                tier1_allow_coupon = v_best_t1_allow_coupon,
                tier1_rule = v_best_t1_rule
            WHERE product_id = v_item_cursor.product_id;

            INSERT INTO pg_temp.tmp_order_applied_promos (
                promotion_id, promo_type, title, scope, funded_by, shop_id,
                discount_type, rule_snapshot, eligible_subtotal, discount_amount,
                product_id, quantity_applied
            ) VALUES (
                v_best_t1_id, v_best_t1_type, v_best_t1_title, v_best_t1_scope, v_best_t1_funded_by, v_best_t1_shop_id,
                v_best_t1_disc_type, v_best_t1_rule, v_item_cursor.base_selling_subtotal, v_best_t1_disc,
                v_item_cursor.product_id, v_item_cursor.quantity
            );
        END IF;
    END LOOP;

    -- ========================================================================
    -- 4A-TIER 2A: Best Shop Promotion per Shop (shop_promotion)
    -- ========================================================================
    FOR v_shop_promo_loop IN
        SELECT DISTINCT shop_id FROM pg_temp.tmp_order_promo_items ORDER BY shop_id ASC
    LOOP
        v_best_sp_found := FALSE;
        v_sp_disc := 0;

        SELECT COALESCE(SUM(base_selling_subtotal - tier1_discount), 0)::BIGINT
        INTO v_sp_eligible_sub
        FROM pg_temp.tmp_order_promo_items
        WHERE shop_id = v_shop_promo_loop.shop_id;

        IF v_sp_eligible_sub > 0 THEN
            FOR v_cand_promo IN
                SELECT pr.*
                FROM public.promotions pr
                WHERE pr.is_active = TRUE
                  AND pr.starts_at <= v_now
                  AND (pr.expires_at IS NULL OR pr.expires_at > v_now)
                  AND pr.promo_type = 'shop_promotion'
                  AND pr.shop_id = v_shop_promo_loop.shop_id
                  AND v_sp_eligible_sub >= pr.min_order_value
                ORDER BY pr.priority ASC, pr.id ASC
            LOOP
                IF v_cand_promo.discount_type = 'fixed' THEN
                    v_cand_disc := ROUND(v_cand_promo.discount_value)::BIGINT;
                ELSE
                    v_cand_disc := ROUND((v_sp_eligible_sub::NUMERIC * v_cand_promo.discount_value) / 100.0)::BIGINT;
                    IF v_cand_promo.max_discount_amount IS NOT NULL THEN
                        v_cand_disc := LEAST(v_cand_disc, v_cand_promo.max_discount_amount);
                    END IF;
                END IF;
                v_cand_disc := GREATEST(0, LEAST(v_cand_disc, v_sp_eligible_sub));

                IF v_cand_disc > v_sp_disc THEN
                    v_sp_disc := v_cand_disc;
                    v_best_sp := v_cand_promo;
                    v_best_sp_found := TRUE;
                END IF;
            END LOOP;

            IF v_sp_disc > 0 AND v_best_sp_found THEN
                UPDATE pg_temp.tmp_order_promo_items
                SET tier2_shop_promo_id = v_best_sp.id,
                    tier2_shop_discount = LEAST(
                        base_selling_subtotal - tier1_discount,
                        FLOOR((v_sp_disc::NUMERIC * (base_selling_subtotal - tier1_discount)::NUMERIC) / v_sp_eligible_sub::NUMERIC)::BIGINT
                    ),
                    tier2_remainder = ((v_sp_disc::NUMERIC * (base_selling_subtotal - tier1_discount)::NUMERIC) / v_sp_eligible_sub::NUMERIC)
                        - FLOOR((v_sp_disc::NUMERIC * (base_selling_subtotal - tier1_discount)::NUMERIC) / v_sp_eligible_sub::NUMERIC),
                    tier2_allow_coupon = tier2_allow_coupon AND v_best_sp.allow_coupon_stacking
                WHERE shop_id = v_shop_promo_loop.shop_id
                  AND (base_selling_subtotal - tier1_discount) > 0;

                SELECT COALESCE(SUM(tier2_shop_discount), 0)::BIGINT
                INTO v_sp_alloc_sum
                FROM pg_temp.tmp_order_promo_items
                WHERE shop_id = v_shop_promo_loop.shop_id;

                v_sp_leftover := v_sp_disc - v_sp_alloc_sum;
                IF v_sp_leftover > 0 THEN
                    FOR v_sp_alloc_row IN
                        SELECT product_id
                        FROM pg_temp.tmp_order_promo_items
                        WHERE shop_id = v_shop_promo_loop.shop_id
                          AND tier2_shop_discount < (base_selling_subtotal - tier1_discount)
                        ORDER BY tier2_remainder DESC, product_id ASC
                        LIMIT v_sp_leftover
                    LOOP
                        UPDATE pg_temp.tmp_order_promo_items
                        SET tier2_shop_discount = tier2_shop_discount + 1
                        WHERE product_id = v_sp_alloc_row.product_id;
                    END LOOP;
                END IF;

                INSERT INTO pg_temp.tmp_order_applied_promos (
                    promotion_id, promo_type, title, scope, funded_by, shop_id,
                    discount_type, rule_snapshot, eligible_subtotal, discount_amount,
                    product_id, quantity_applied
                ) VALUES (
                    v_best_sp.id, v_best_sp.promo_type, v_best_sp.title, v_best_sp.scope, v_best_sp.funded_by, v_best_sp.shop_id,
                    v_best_sp.discount_type,
                    jsonb_build_object('discountType', v_best_sp.discount_type, 'discountValue', v_best_sp.discount_value, 'minOrderValue', v_best_sp.min_order_value, 'maxDiscountAmount', v_best_sp.max_discount_amount),
                    v_sp_eligible_sub, v_sp_disc, NULL, 1
                );
            END IF;
        END IF;
    END LOOP;

    -- ========================================================================
    -- 4A-TIER 2B: Best Festival Campaign (festival_campaign)
    -- ========================================================================
    v_best_fest_found := FALSE;
    v_best_fest_disc := 0;

    FOR v_fest IN
        SELECT pr.*
        FROM public.promotions pr
        WHERE pr.is_active = TRUE
          AND pr.starts_at <= v_now
          AND (pr.expires_at IS NULL OR pr.expires_at > v_now)
          AND pr.promo_type = 'festival_campaign'
        ORDER BY pr.priority ASC, pr.id ASC
    LOOP
        SELECT COALESCE(SUM(
            CASE WHEN v_fest.is_stackable THEN GREATEST(0, base_selling_subtotal - tier1_discount - tier2_shop_discount)
                 WHEN tier2_shop_discount = 0 THEN GREATEST(0, base_selling_subtotal - tier1_discount)
                 ELSE 0 END
        ), 0)::BIGINT
        INTO v_fest_eligible_sub
        FROM pg_temp.tmp_order_promo_items it
        WHERE (
            v_fest.target_type = 'all'
            OR (v_fest.target_type = 'products' AND EXISTS (
                SELECT 1 FROM public.promotion_products pp WHERE pp.promotion_id = v_fest.id AND pp.product_id = it.product_id
            ))
            OR (v_fest.target_type = 'categories' AND it.category IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.promotion_categories pc WHERE pc.promotion_id = v_fest.id AND LOWER(pc.category_name) = LOWER(it.category)
            ))
            OR (v_fest.target_type = 'shops' AND EXISTS (
                SELECT 1 FROM public.promotion_shops ps WHERE ps.promotion_id = v_fest.id AND ps.shop_id = it.shop_id
            ))
        );

        IF v_fest_eligible_sub > 0 AND v_fest_eligible_sub >= v_fest.min_order_value THEN
            IF v_fest.discount_type = 'fixed' THEN
                v_fest_disc := ROUND(v_fest.discount_value)::BIGINT;
            ELSE
                v_fest_disc := ROUND((v_fest_eligible_sub::NUMERIC * v_fest.discount_value) / 100.0)::BIGINT;
                IF v_fest.max_discount_amount IS NOT NULL THEN
                    v_fest_disc := LEAST(v_fest_disc, v_fest.max_discount_amount);
                END IF;
            END IF;
            v_fest_disc := GREATEST(0, LEAST(v_fest_disc, v_fest_eligible_sub));

            IF v_fest_disc > v_best_fest_disc THEN
                v_best_fest_disc := v_fest_disc;
                v_best_fest_sub := v_fest_eligible_sub;
                v_best_fest := v_fest;
                v_best_fest_found := TRUE;
            END IF;
        END IF;
    END LOOP;

    IF v_best_fest_disc > 0 AND v_best_fest_found THEN
        UPDATE pg_temp.tmp_order_promo_items it
        SET tier2_eligible = (
                (v_best_fest.is_stackable OR it.tier2_shop_discount = 0)
                AND (
                    v_best_fest.target_type = 'all'
                    OR (v_best_fest.target_type = 'products' AND EXISTS (
                        SELECT 1 FROM public.promotion_products pp WHERE pp.promotion_id = v_best_fest.id AND pp.product_id = it.product_id
                    ))
                    OR (v_best_fest.target_type = 'categories' AND it.category IS NOT NULL AND EXISTS (
                        SELECT 1 FROM public.promotion_categories pc WHERE pc.promotion_id = v_best_fest.id AND LOWER(pc.category_name) = LOWER(it.category)
                    ))
                    OR (v_best_fest.target_type = 'shops' AND EXISTS (
                        SELECT 1 FROM public.promotion_shops ps WHERE ps.promotion_id = v_best_fest.id AND ps.shop_id = it.shop_id
                    ))
                )
            ),
            tier2_remainder = 0
        WHERE it.product_id IS NOT NULL;

        UPDATE pg_temp.tmp_order_promo_items
        SET tier2_fest_promo_id = v_best_fest.id,
            tier2_fest_discount = LEAST(
                GREATEST(0, base_selling_subtotal - tier1_discount - tier2_shop_discount),
                FLOOR((v_best_fest_disc::NUMERIC * GREATEST(0, base_selling_subtotal - tier1_discount - tier2_shop_discount)::NUMERIC) / v_best_fest_sub::NUMERIC)::BIGINT
            ),
            tier2_remainder = ((v_best_fest_disc::NUMERIC * GREATEST(0, base_selling_subtotal - tier1_discount - tier2_shop_discount)::NUMERIC) / v_best_fest_sub::NUMERIC)
                - FLOOR((v_best_fest_disc::NUMERIC * GREATEST(0, base_selling_subtotal - tier1_discount - tier2_shop_discount)::NUMERIC) / v_best_fest_sub::NUMERIC),
            tier2_allow_coupon = tier2_allow_coupon AND v_best_fest.allow_coupon_stacking
        WHERE tier2_eligible = TRUE
          AND GREATEST(0, base_selling_subtotal - tier1_discount - tier2_shop_discount) > 0;

        SELECT COALESCE(SUM(tier2_fest_discount), 0)::BIGINT
        INTO v_fest_alloc_sum
        FROM pg_temp.tmp_order_promo_items
        WHERE tier2_eligible = TRUE;

        v_fest_leftover := v_best_fest_disc - v_fest_alloc_sum;
        IF v_fest_leftover > 0 THEN
            FOR v_fest_alloc_row IN
                SELECT product_id
                FROM pg_temp.tmp_order_promo_items
                WHERE tier2_eligible = TRUE
                  AND tier2_fest_discount < GREATEST(0, base_selling_subtotal - tier1_discount - tier2_shop_discount)
                ORDER BY tier2_remainder DESC, product_id ASC
                LIMIT v_fest_leftover
            LOOP
                UPDATE pg_temp.tmp_order_promo_items
                SET tier2_fest_discount = tier2_fest_discount + 1
                WHERE product_id = v_fest_alloc_row.product_id;
            END LOOP;
        END IF;

        INSERT INTO pg_temp.tmp_order_applied_promos (
            promotion_id, promo_type, title, scope, funded_by, shop_id,
            discount_type, rule_snapshot, eligible_subtotal, discount_amount,
            product_id, quantity_applied
        ) VALUES (
            v_best_fest.id, v_best_fest.promo_type, v_best_fest.title, v_best_fest.scope, v_best_fest.funded_by, NULL,
            v_best_fest.discount_type,
            jsonb_build_object('discountType', v_best_fest.discount_type, 'discountValue', v_best_fest.discount_value, 'minOrderValue', v_best_fest.min_order_value, 'maxDiscountAmount', v_best_fest.max_discount_amount, 'badgeText', v_best_fest.badge_text),
            v_best_fest_sub, v_best_fest_disc, NULL, 1
        );
    END IF;

    -- Finalize combined promo sums per item
    UPDATE pg_temp.tmp_order_promo_items
    SET promo_discount = tier1_discount + tier2_shop_discount + tier2_fest_discount,
        platform_promo_discount = (CASE WHEN tier1_funded_by = 'platform' THEN tier1_discount ELSE 0 END) + tier2_fest_discount,
        seller_promo_discount = (CASE WHEN tier1_funded_by = 'seller' THEN tier1_discount ELSE 0 END) + tier2_shop_discount,
        post_promo_subtotal = GREATEST(0, base_selling_subtotal - (tier1_discount + tier2_shop_discount + tier2_fest_discount)),
        post_coupon_subtotal = GREATEST(0, base_selling_subtotal - (tier1_discount + tier2_shop_discount + tier2_fest_discount)),
        is_coupon_allowed = (tier1_allow_coupon AND tier2_allow_coupon)
    WHERE product_id IS NOT NULL;

    SELECT COALESCE(SUM(promo_discount), 0)::BIGINT
    INTO v_promo_discount_total
    FROM pg_temp.tmp_order_promo_items;

    IF v_promo_discount_total > 0 THEN
        SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
                'promotionId', agg.promotion_id,
                'promoType', agg.promo_type,
                'title', agg.title,
                'scope', agg.scope,
                'fundedBy', agg.funded_by,
                'shopId', agg.shop_id,
                'discountType', agg.discount_type,
                'rule', agg.rule_snapshot,
                'eligibleSubtotal', agg.eligible_subtotal,
                'discountAmount', agg.discount_amount
            )
            ORDER BY agg.promo_type, agg.promotion_id
        ), '[]'::jsonb)
        INTO v_order_promotion_snapshot
        FROM (
            SELECT
                promotion_id,
                promo_type,
                title,
                scope,
                funded_by,
                shop_id,
                discount_type,
                MAX(rule_snapshot::text)::jsonb AS rule_snapshot,
                SUM(eligible_subtotal)::BIGINT AS eligible_subtotal,
                SUM(discount_amount)::BIGINT AS discount_amount
            FROM pg_temp.tmp_order_applied_promos
            GROUP BY promotion_id, promo_type, title, scope, funded_by, shop_id, discount_type
        ) agg;
    ELSE
        v_order_promotion_snapshot := NULL;
    END IF;

    -- ========================================================================
    -- 4B-TIER 3: Lock, Validate & Allocate Coupon (on post_promo_subtotal)
    -- ========================================================================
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
            UPDATE pg_temp.tmp_order_promo_items
            SET is_coupon_eligible = (shop_id = v_coupon.shop_id AND is_coupon_allowed = TRUE)
            WHERE product_id IS NOT NULL;
        ELSE
            v_coupon_shop_name := NULL;
            UPDATE pg_temp.tmp_order_promo_items
            SET is_coupon_eligible = (is_coupon_allowed = TRUE)
            WHERE product_id IS NOT NULL;
        END IF;

        SELECT COUNT(*)::INTEGER, COALESCE(SUM(post_promo_subtotal), 0)::BIGINT
        INTO v_coupon_eligible_count, v_eligible_subtotal
        FROM pg_temp.tmp_order_promo_items
        WHERE is_coupon_eligible = TRUE;

        IF v_coupon_eligible_count = 0 THEN
            IF EXISTS (
                SELECT 1 FROM pg_temp.tmp_order_promo_items
                WHERE (v_coupon.scope <> 'shop' OR shop_id = v_coupon.shop_id)
                  AND is_coupon_allowed = FALSE
            ) THEN
                RAISE EXCEPTION 'COUPON_NOT_STACKABLE_WITH_PROMO: Coupon "%" cannot be stacked with active promotional offers on your items.', v_coupon.code;
            ELSIF v_coupon.scope = 'shop' THEN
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

        UPDATE pg_temp.tmp_order_promo_items
        SET allocated_coupon_discount = LEAST(
                post_promo_subtotal,
                FLOOR((v_coupon_discount_total::NUMERIC * post_promo_subtotal::NUMERIC) / v_eligible_subtotal::NUMERIC)::BIGINT
            ),
            coupon_remainder = ((v_coupon_discount_total::NUMERIC * post_promo_subtotal::NUMERIC) / v_eligible_subtotal::NUMERIC)
                - FLOOR((v_coupon_discount_total::NUMERIC * post_promo_subtotal::NUMERIC) / v_eligible_subtotal::NUMERIC)
        WHERE is_coupon_eligible = TRUE AND post_promo_subtotal > 0;

        SELECT COALESCE(SUM(allocated_coupon_discount), 0)::BIGINT
        INTO v_allocated_sum
        FROM pg_temp.tmp_order_promo_items
        WHERE is_coupon_eligible = TRUE;

        v_leftover := v_coupon_discount_total - v_allocated_sum;
        IF v_leftover > 0 THEN
            FOR v_alloc_row IN
                SELECT product_id
                FROM pg_temp.tmp_order_promo_items
                WHERE is_coupon_eligible = TRUE
                  AND allocated_coupon_discount < post_promo_subtotal
                ORDER BY coupon_remainder DESC, product_id ASC
                LIMIT v_leftover
            LOOP
                UPDATE pg_temp.tmp_order_promo_items
                SET allocated_coupon_discount = allocated_coupon_discount + 1
                WHERE product_id = v_alloc_row.product_id;
            END LOOP;
        END IF;

        UPDATE pg_temp.tmp_order_promo_items
        SET post_coupon_subtotal = GREATEST(0, post_promo_subtotal - allocated_coupon_discount)
        WHERE product_id IS NOT NULL;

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

    -- ========================================================================
    -- 4C-TIER 4: Loyalty Points Redemption & Pending Earn
    -- ========================================================================
    SELECT * INTO v_loyalty_settings
    FROM public.loyalty_program_settings
    WHERE id = 1;

    v_loyalty_acc := public.ensure_loyalty_account(p_user_id);
    SELECT * INTO v_loyalty_acc
    FROM public.loyalty_accounts
    WHERE user_id = p_user_id
    FOR UPDATE;

    SELECT COALESCE(SUM(post_coupon_subtotal), 0)::BIGINT
    INTO v_post_coupon_payable
    FROM pg_temp.tmp_order_promo_items;

    IF COALESCE(p_redeem_loyalty_points, FALSE) = TRUE
       AND COALESCE(v_loyalty_settings.is_enabled, TRUE) = TRUE
       AND v_post_coupon_payable > 0 THEN

        v_max_loyalty_inr := FLOOR((v_post_coupon_payable::NUMERIC * v_loyalty_settings.max_redemption_percent) / 100.0)::BIGINT;
        v_max_loyalty_pts := FLOOR(v_max_loyalty_inr::NUMERIC / v_loyalty_settings.point_value_inr)::BIGINT;

        IF p_loyalty_points_requested IS NOT NULL THEN
            IF p_loyalty_points_requested < v_loyalty_settings.min_redeem_points THEN
                RAISE EXCEPTION 'LOYALTY_MIN_REDEEM_NOT_MET: Minimum % loyalty points are required to redeem.',
                    v_loyalty_settings.min_redeem_points;
            END IF;
            IF p_loyalty_points_requested > v_loyalty_acc.available_points THEN
                RAISE EXCEPTION 'INSUFFICIENT_LOYALTY_POINTS: Requested % points exceeds available balance (%).',
                    p_loyalty_points_requested, v_loyalty_acc.available_points;
            END IF;
            v_points_to_redeem := LEAST(p_loyalty_points_requested, v_max_loyalty_pts);
        ELSE
            v_points_to_redeem := LEAST(v_loyalty_acc.available_points, v_max_loyalty_pts);
            IF v_points_to_redeem < v_loyalty_settings.min_redeem_points THEN
                v_points_to_redeem := 0;
            END IF;
        END IF;

        IF v_points_to_redeem > 0 THEN
            v_loyalty_discount_total := LEAST(
                v_post_coupon_payable,
                FLOOR(v_points_to_redeem::NUMERIC * v_loyalty_settings.point_value_inr)::BIGINT
            );

            IF v_loyalty_discount_total > 0 THEN
                UPDATE pg_temp.tmp_order_promo_items
                SET allocated_loyalty_discount = LEAST(
                        post_coupon_subtotal,
                        FLOOR((v_loyalty_discount_total::NUMERIC * post_coupon_subtotal::NUMERIC) / v_post_coupon_payable::NUMERIC)::BIGINT
                    ),
                    loyalty_remainder = ((v_loyalty_discount_total::NUMERIC * post_coupon_subtotal::NUMERIC) / v_post_coupon_payable::NUMERIC)
                        - FLOOR((v_loyalty_discount_total::NUMERIC * post_coupon_subtotal::NUMERIC) / v_post_coupon_payable::NUMERIC)
                WHERE post_coupon_subtotal > 0;

                SELECT COALESCE(SUM(allocated_loyalty_discount), 0)::BIGINT
                INTO v_loyalty_alloc_sum
                FROM pg_temp.tmp_order_promo_items;

                v_loyalty_leftover := v_loyalty_discount_total - v_loyalty_alloc_sum;
                IF v_loyalty_leftover > 0 THEN
                    FOR v_loyalty_alloc_row IN
                        SELECT product_id
                        FROM pg_temp.tmp_order_promo_items
                        WHERE allocated_loyalty_discount < post_coupon_subtotal
                        ORDER BY loyalty_remainder DESC, product_id ASC
                        LIMIT v_loyalty_leftover
                    LOOP
                        UPDATE pg_temp.tmp_order_promo_items
                        SET allocated_loyalty_discount = allocated_loyalty_discount + 1
                        WHERE product_id = v_loyalty_alloc_row.product_id;
                    END LOOP;
                END IF;
            END IF;
        END IF;
    END IF;

    v_discount_total := v_product_discount_total + v_promo_discount_total + v_coupon_discount_total + v_loyalty_discount_total;
    v_grand_total := v_subtotal - v_discount_total + v_shipping_total + v_tax_total;

    IF COALESCE(v_loyalty_settings.is_enabled, TRUE) = TRUE AND COALESCE(v_loyalty_settings.points_per_100_inr, 0) > 0 THEN
        v_loyalty_points_earned := FLOOR(GREATEST(0, v_subtotal - v_discount_total)::NUMERIC / 100.0)::BIGINT * v_loyalty_settings.points_per_100_inr;
    END IF;

    IF v_points_to_redeem > 0 OR v_loyalty_points_earned > 0 THEN
        v_order_loyalty_snapshot := jsonb_build_object(
            'pointsRedeemed', v_points_to_redeem,
            'loyaltyDiscountAmount', v_loyalty_discount_total,
            'pointValueInr', COALESCE(v_loyalty_settings.point_value_inr, 1),
            'pointsEarnedPending', v_loyalty_points_earned,
            'fundedBy', 'platform',
            'appliedAt', v_now
        );
    END IF;

    v_order_number := 'ORD-' || TO_CHAR(v_now, 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    -- 5. Insert Parent Order (with immutable snapshots)
    INSERT INTO public.orders (
        order_number, user_id, status, payment_status, payment_method, currency,
        subtotal, product_discount_total, promotion_discount_total, coupon_discount_total,
        loyalty_discount_total, discount_total,
        loyalty_points_redeemed, loyalty_points_earned,
        coupon_id, coupon_code_snapshot, coupon_snapshot,
        promotion_snapshot, loyalty_snapshot,
        shipping_total, tax_total, grand_total,
        shipping_address_id, shipping_address_snapshot, customer_name, customer_phone,
        buyer_gstin, buyer_business_name, place_of_supply_state, place_of_supply_code,
        notes, idempotency_key, idempotency_hash
    ) VALUES (
        v_order_number, p_user_id, v_initial_order_status, 'unpaid', v_payment_method, 'INR',
        v_subtotal, v_product_discount_total, v_promo_discount_total, v_coupon_discount_total,
        v_loyalty_discount_total, v_discount_total,
        v_points_to_redeem, v_loyalty_points_earned,
        v_coupon_id, v_coupon_code_snapshot, v_order_coupon_snapshot,
        v_order_promotion_snapshot, v_order_loyalty_snapshot,
        v_shipping_total, v_tax_total, v_grand_total,
        v_address.id, v_address_snapshot, v_customer_name, v_customer_phone,
        v_buyer_gstin, v_buyer_business_name, v_pos_state, v_pos_code,
        p_notes, p_idempotency_key, p_idempotency_hash
    ) RETURNING id INTO v_order_id;

    -- 5B. Record order_promotions & promotion_redemptions
    IF v_promo_discount_total > 0 THEN
        INSERT INTO public.order_promotions (
            order_id, promotion_id, promo_type_snapshot, title_snapshot,
            scope_snapshot, funded_by_snapshot, shop_id_snapshot,
            discount_type_snapshot, rule_snapshot, eligible_subtotal, discount_amount
        )
        SELECT
            v_order_id,
            agg.promotion_id,
            agg.promo_type,
            agg.title,
            agg.scope,
            agg.funded_by,
            agg.shop_id,
            agg.discount_type,
            agg.rule_snapshot,
            agg.eligible_subtotal,
            agg.discount_amount
        FROM (
            SELECT
                promotion_id,
                promo_type,
                title,
                scope,
                funded_by,
                shop_id,
                discount_type,
                MAX(rule_snapshot::text)::jsonb AS rule_snapshot,
                SUM(eligible_subtotal)::BIGINT AS eligible_subtotal,
                SUM(discount_amount)::BIGINT AS discount_amount
            FROM pg_temp.tmp_order_applied_promos
            GROUP BY promotion_id, promo_type, title, scope, funded_by, shop_id, discount_type
        ) agg;

        INSERT INTO public.promotion_redemptions (
            promotion_id, order_id, user_id, product_id,
            promo_type_snapshot, funded_by_snapshot, quantity_applied, discount_amount,
            status, reserved_at, redeemed_at
        )
        SELECT
            tap.promotion_id,
            v_order_id,
            p_user_id,
            tap.product_id,
            tap.promo_type,
            tap.funded_by,
            GREATEST(1, tap.quantity_applied),
            tap.discount_amount,
            CASE WHEN v_payment_method = 'cod' THEN 'redeemed' ELSE 'reserved' END,
            v_now,
            CASE WHEN v_payment_method = 'cod' THEN v_now ELSE NULL END
        FROM pg_temp.tmp_order_applied_promos tap;
    END IF;

    -- 5C. Record coupon redemption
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

    -- 5D. Loyalty account deduction (redeem) & pending earn ledger entries
    IF v_points_to_redeem > 0 THEN
        UPDATE public.loyalty_accounts
        SET available_points = available_points - v_points_to_redeem,
            lifetime_redeemed = lifetime_redeemed + v_points_to_redeem,
            updated_at = v_now
        WHERE user_id = p_user_id
        RETURNING available_points INTO v_new_available_pts;

        INSERT INTO public.loyalty_ledger_entries (
            user_id, order_id, entry_type, points_delta, balance_after, inr_value,
            status, idempotency_key, description, metadata
        ) VALUES (
            p_user_id, v_order_id,
            CASE WHEN v_payment_method = 'cod' THEN 'redeem_confirm' ELSE 'redeem_reserve' END,
            -v_points_to_redeem,
            v_new_available_pts,
            v_loyalty_discount_total,
            CASE WHEN v_payment_method = 'cod' THEN 'completed' ELSE 'pending' END,
            'order:redeem:' || v_order_id::TEXT,
            'Redeemed ' || v_points_to_redeem || ' loyalty points on order ' || v_order_number,
            jsonb_build_object('orderNumber', v_order_number, 'paymentMethod', v_payment_method)
        );
    END IF;

    IF v_loyalty_points_earned > 0 THEN
        UPDATE public.loyalty_accounts
        SET pending_points = pending_points + v_loyalty_points_earned,
            updated_at = v_now
        WHERE user_id = p_user_id
        RETURNING available_points INTO v_new_available_pts;

        INSERT INTO public.loyalty_ledger_entries (
            user_id, order_id, entry_type, points_delta, balance_after, inr_value,
            status, idempotency_key, description, metadata
        ) VALUES (
            p_user_id, v_order_id,
            'earn_pending',
            v_loyalty_points_earned,
            v_new_available_pts,
            FLOOR(v_loyalty_points_earned::NUMERIC * COALESCE(v_loyalty_settings.point_value_inr, 1))::BIGINT,
            'pending',
            'order:earn_pending:' || v_order_id::TEXT,
            'Pending loyalty points for order ' || v_order_number || ' (unlocks on delivery)',
            jsonb_build_object('orderNumber', v_order_number)
        );
    END IF;

    -- 6. Insert Parent Order Status History
    INSERT INTO public.order_status_history (
        order_id, previous_status, new_status, changed_by, reason
    ) VALUES (
        v_order_id, NULL, v_initial_order_status, p_user_id, v_order_history_reason
    );

    -- 7. Create Seller Sub-Orders, Order Items (post-all-discounts GST Snapshots) & Apply Inventory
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
        FROM pg_temp.tmp_order_promo_items t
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
            COALESCE(SUM(promo_discount), 0)::BIGINT,
            COALESCE(SUM(platform_promo_discount), 0)::BIGINT,
            COALESCE(SUM(seller_promo_discount), 0)::BIGINT,
            COALESCE(SUM(allocated_coupon_discount), 0)::BIGINT,
            COALESCE(SUM(allocated_loyalty_discount), 0)::BIGINT
        INTO
            v_seller_subtotal,
            v_seller_product_discount,
            v_seller_promo_discount,
            v_seller_platform_promo_subsidy,
            v_seller_absorbed_promo_discount,
            v_seller_coupon_discount,
            v_seller_loyalty_discount
        FROM pg_temp.tmp_order_promo_items
        WHERE shop_id = v_seller_shop.shop_id;

        v_seller_discount := v_seller_product_discount + v_seller_promo_discount + v_seller_coupon_discount + v_seller_loyalty_discount;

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

        IF v_seller_promo_discount > 0 THEN
            v_seller_promotion_snapshot := jsonb_build_object(
                'promotionDiscountAllocated', v_seller_promo_discount,
                'platformSubsidy', v_seller_platform_promo_subsidy,
                'sellerAbsorbedDiscount', v_seller_absorbed_promo_discount
            );
        ELSE
            v_seller_promotion_snapshot := NULL;
        END IF;

        IF v_seller_loyalty_discount > 0 THEN
            v_seller_loyalty_snapshot := jsonb_build_object(
                'loyaltyDiscountAllocated', v_seller_loyalty_discount,
                'platformSubsidy', v_seller_loyalty_discount
            );
        ELSE
            v_seller_loyalty_snapshot := NULL;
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
            subtotal, product_discount_total, promotion_discount_total, coupon_discount_total,
            loyalty_discount_total, discount_total,
            platform_coupon_subsidy, seller_coupon_discount,
            platform_promo_subsidy, seller_promo_discount, platform_loyalty_subsidy,
            coupon_snapshot, promotion_snapshot, loyalty_snapshot,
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
            v_seller_subtotal, v_seller_product_discount, v_seller_promo_discount, v_seller_coupon_discount,
            v_seller_loyalty_discount, v_seller_discount,
            v_seller_platform_subsidy, v_seller_absorbed_discount,
            v_seller_platform_promo_subsidy, v_seller_absorbed_promo_discount, v_seller_loyalty_discount,
            v_seller_coupon_snapshot, v_seller_promotion_snapshot, v_seller_loyalty_snapshot,
            v_seller_shipping, 0, v_seller_total
        ) RETURNING id INTO v_seller_order_id;

        INSERT INTO public.order_status_history (
            seller_order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            v_seller_order_id, NULL, v_initial_seller_status, p_user_id, v_seller_history_reason
        );

        FOR v_item_row IN
            SELECT *
            FROM pg_temp.tmp_order_promo_items
            WHERE shop_id = v_seller_shop.shop_id
            ORDER BY product_id ASC
        LOOP
            v_item_unit_price := v_item_row.unit_price;
            v_item_product_discount := v_item_row.product_discount;
            v_item_promo_discount := v_item_row.promo_discount;
            v_item_coupon_discount := v_item_row.allocated_coupon_discount;
            v_item_loyalty_discount := v_item_row.allocated_loyalty_discount;
            v_item_discount := v_item_product_discount + v_item_promo_discount + v_item_coupon_discount + v_item_loyalty_discount;

            IF v_item_promo_discount > 0 THEN
                v_item_promo_breakdown := jsonb_build_object(
                    'tier1PromoId', v_item_row.tier1_promo_id,
                    'tier1PromoType', v_item_row.tier1_promo_type,
                    'tier1Title', v_item_row.tier1_title,
                    'tier1Discount', v_item_row.tier1_discount,
                    'tier2ShopPromoId', v_item_row.tier2_shop_promo_id,
                    'tier2ShopDiscount', v_item_row.tier2_shop_discount,
                    'tier2FestPromoId', v_item_row.tier2_fest_promo_id,
                    'tier2FestDiscount', v_item_row.tier2_fest_discount
                );
            ELSE
                v_item_promo_breakdown := NULL;
            END IF;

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
                product_discount_amount, promotion_discount_amount, coupon_discount_amount,
                loyalty_discount_amount, discount_amount, promotion_breakdown_snapshot,
                tax_amount, line_total, currency,
                hsn_code_snapshot, gst_rate_snapshot, tax_category_snapshot, is_tax_inclusive_snapshot,
                taxable_amount, cgst_amount, sgst_amount, igst_amount
            ) VALUES (
                v_seller_order_id, v_item_row.product_id, v_item_row.product_name, v_item_row.product_sku, v_item_row.product_image_url,
                jsonb_build_object('color', v_item_row.color, 'size', v_item_row.size),
                v_item_unit_price, v_item_row.quantity,
                v_item_product_discount, v_item_promo_discount, v_item_coupon_discount,
                v_item_loyalty_discount, v_item_discount, v_item_promo_breakdown,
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
        'promotionDiscountTotal', o.promotion_discount_total,
        'couponDiscountTotal', o.coupon_discount_total,
        'loyaltyDiscountTotal', o.loyalty_discount_total,
        'loyaltyPointsRedeemed', o.loyalty_points_redeemed,
        'loyaltyPointsEarned', o.loyalty_points_earned,
        'discountTotal', o.discount_total,
        'couponCodeSnapshot', o.coupon_code_snapshot,
        'couponSnapshot', o.coupon_snapshot,
        'promotionSnapshot', o.promotion_snapshot,
        'loyaltySnapshot', o.loyalty_snapshot,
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

REVOKE EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, BIGINT) TO service_role;

-- ============================================================================
-- 4. DEFERRED LIFECYCLE TRIGGERS: PROMO FLASH STOCK, LOYALTY & REFERRALS
-- ============================================================================
CREATE OR REPLACE FUNCTION public._compute_loyalty_tier(p_lifetime_earned BIGINT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
    IF p_lifetime_earned >= 5000 THEN
        RETURN 'platinum';
    ELSIF p_lifetime_earned >= 2000 THEN
        RETURN 'gold';
    ELSIF p_lifetime_earned >= 500 THEN
        RETURN 'silver';
    END IF;
    RETURN 'bronze';
END;
$$;

CREATE OR REPLACE FUNCTION public._sync_order_promos_and_loyalty_on_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pred RECORD;
    v_acc public.loyalty_accounts%ROWTYPE;
    v_settings public.loyalty_program_settings%ROWTYPE;
    v_earn_entry public.loyalty_ledger_entries%ROWTYPE;
    v_redeem_entry public.loyalty_ledger_entries%ROWTYPE;
    v_referral public.referrals%ROWTYPE;
    v_ref_acc public.loyalty_accounts%ROWTYPE;
    v_new_bal BIGINT;
    v_new_lifetime BIGINT;
    v_now TIMESTAMPTZ := NOW();
    v_net_cash BIGINT;
BEGIN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NULL;
    END IF;

    -- A. Release promo slots + refund loyalty + void pending earn on fail/cancel
    IF NEW.status IN ('payment_failed', 'cancelled') THEN
        FOR v_pred IN
            SELECT * FROM public.promotion_redemptions
            WHERE order_id = NEW.id AND status IN ('reserved', 'redeemed')
            ORDER BY id ASC
            FOR UPDATE
        LOOP
            UPDATE public.promotion_redemptions
            SET status = 'released',
                released_at = v_now,
                release_reason = NEW.status,
                updated_at = v_now
            WHERE id = v_pred.id;

            IF v_pred.product_id IS NOT NULL THEN
                UPDATE public.promotion_products
                SET flash_sold_count = GREATEST(0, flash_sold_count - v_pred.quantity_applied),
                    updated_at = v_now
                WHERE promotion_id = v_pred.promotion_id
                  AND product_id = v_pred.product_id
                  AND flash_sold_count > 0;
            END IF;
        END LOOP;

        SELECT * INTO v_acc
        FROM public.loyalty_accounts
        WHERE user_id = NEW.user_id
        FOR UPDATE;

        IF FOUND THEN
            -- Refund redeemed points once
            SELECT * INTO v_redeem_entry
            FROM public.loyalty_ledger_entries
            WHERE idempotency_key = 'order:redeem:' || NEW.id::TEXT
              AND NOT EXISTS (
                  SELECT 1 FROM public.loyalty_ledger_entries r
                  WHERE r.idempotency_key = 'order:redeem_refund:' || NEW.id::TEXT
              );

            IF FOUND THEN
                IF v_redeem_entry.points_delta < 0 THEN
                UPDATE public.loyalty_accounts
                SET available_points = available_points + ABS(v_redeem_entry.points_delta),
                    lifetime_redeemed = GREATEST(0, lifetime_redeemed - ABS(v_redeem_entry.points_delta)),
                    updated_at = v_now
                WHERE user_id = NEW.user_id
                RETURNING available_points INTO v_new_bal;

                INSERT INTO public.loyalty_ledger_entries (
                    user_id, order_id, entry_type, points_delta, balance_after, inr_value,
                    status, idempotency_key, description, metadata
                ) VALUES (
                    NEW.user_id, NEW.id, 'redeem_refund', ABS(v_redeem_entry.points_delta),
                    v_new_bal, v_redeem_entry.inr_value, 'completed',
                    'order:redeem_refund:' || NEW.id::TEXT,
                    'Refunded redeemed loyalty points due to ' || NEW.status || ' on order ' || NEW.order_number,
                    jsonb_build_object('reason', NEW.status)
                )
                ON CONFLICT (idempotency_key) DO NOTHING;
                END IF;
            END IF;

            -- Void pending earn once
            SELECT * INTO v_earn_entry
            FROM public.loyalty_ledger_entries
            WHERE idempotency_key = 'order:earn_pending:' || NEW.id::TEXT
              AND status = 'pending'
            FOR UPDATE;

            IF FOUND THEN
                UPDATE public.loyalty_ledger_entries
                SET status = 'voided',
                    updated_at = v_now
                WHERE id = v_earn_entry.id;

                UPDATE public.loyalty_accounts
                SET pending_points = GREATEST(0, pending_points - v_earn_entry.points_delta),
                    updated_at = v_now
                WHERE user_id = NEW.user_id
                RETURNING available_points INTO v_new_bal;

                INSERT INTO public.loyalty_ledger_entries (
                    user_id, order_id, entry_type, points_delta, balance_after, inr_value,
                    status, idempotency_key, description, metadata
                ) VALUES (
                    NEW.user_id, NEW.id, 'earn_voided', -v_earn_entry.points_delta,
                    v_new_bal, 0, 'completed',
                    'order:earn_voided:' || NEW.id::TEXT,
                    'Voided pending loyalty points due to ' || NEW.status || ' on order ' || NEW.order_number,
                    jsonb_build_object('reason', NEW.status)
                )
                ON CONFLICT (idempotency_key) DO NOTHING;
            END IF;
        END IF;

    -- B. Confirm reserved promos & redeem on online payment capture
    ELSIF NEW.status = 'placed' AND OLD.status IN ('pending_payment', 'payment_failed') THEN
        UPDATE public.promotion_redemptions
        SET status = 'redeemed',
            redeemed_at = COALESCE(redeemed_at, v_now),
            updated_at = v_now
        WHERE order_id = NEW.id AND status = 'reserved';

        UPDATE public.loyalty_ledger_entries
        SET entry_type = 'redeem_confirm',
            status = 'completed',
            updated_at = v_now
        WHERE idempotency_key = 'order:redeem:' || NEW.id::TEXT
          AND status = 'pending';

    -- C. Credit pending loyalty earn & unlock referral reward upon delivery
    ELSIF NEW.status = 'delivered' AND OLD.status <> 'delivered' THEN
        SELECT * INTO v_settings FROM public.loyalty_program_settings WHERE id = 1;
        SELECT * INTO v_acc FROM public.loyalty_accounts WHERE user_id = NEW.user_id FOR UPDATE;

        IF FOUND THEN
            SELECT * INTO v_earn_entry
            FROM public.loyalty_ledger_entries
            WHERE idempotency_key = 'order:earn_pending:' || NEW.id::TEXT
              AND status = 'pending'
            FOR UPDATE;

            IF FOUND THEN
                UPDATE public.loyalty_ledger_entries
                SET status = 'completed',
                    updated_at = v_now
                WHERE id = v_earn_entry.id;

                UPDATE public.loyalty_accounts
                SET pending_points = GREATEST(0, pending_points - v_earn_entry.points_delta),
                    available_points = available_points + v_earn_entry.points_delta,
                    lifetime_earned = lifetime_earned + v_earn_entry.points_delta,
                    tier = public._compute_loyalty_tier(lifetime_earned + v_earn_entry.points_delta),
                    updated_at = v_now
                WHERE user_id = NEW.user_id
                RETURNING available_points INTO v_new_bal;

                INSERT INTO public.loyalty_ledger_entries (
                    user_id, order_id, entry_type, points_delta, balance_after, inr_value,
                    status, idempotency_key, description, metadata
                ) VALUES (
                    NEW.user_id, NEW.id, 'earn_credited', v_earn_entry.points_delta,
                    v_new_bal, v_earn_entry.inr_value, 'completed',
                    'order:earn_credited:' || NEW.id::TEXT,
                    'Credited ' || v_earn_entry.points_delta || ' loyalty points upon delivery of ' || NEW.order_number,
                    jsonb_build_object('orderNumber', NEW.order_number)
                )
                ON CONFLICT (idempotency_key) DO NOTHING;
            END IF;
        END IF;

        -- Referral reward unlock on first qualifying delivered order
        IF COALESCE(v_settings.referral_enabled, TRUE) = TRUE THEN
            v_net_cash := GREATEST(0, NEW.subtotal - NEW.discount_total);
            IF v_net_cash >= COALESCE(v_settings.referral_min_order_amount, 0) THEN
                SELECT * INTO v_referral
                FROM public.referrals
                WHERE referee_user_id = NEW.user_id
                  AND status = 'pending'
                FOR UPDATE;

                IF FOUND THEN
                    UPDATE public.referrals
                    SET status = 'rewarded',
                        qualifying_order_id = NEW.id,
                        referrer_reward_points = COALESCE(v_settings.referrer_reward_points, 0),
                        referee_reward_points = COALESCE(v_settings.referee_reward_points, 0),
                        qualified_at = v_now,
                        rewarded_at = v_now,
                        updated_at = v_now
                    WHERE id = v_referral.id;

                    -- Credit Referee
                    IF COALESCE(v_settings.referee_reward_points, 0) > 0 THEN
                        UPDATE public.loyalty_accounts
                        SET available_points = available_points + v_settings.referee_reward_points,
                            lifetime_earned = lifetime_earned + v_settings.referee_reward_points,
                            tier = public._compute_loyalty_tier(lifetime_earned + v_settings.referee_reward_points),
                            updated_at = v_now
                        WHERE user_id = v_referral.referee_user_id
                        RETURNING available_points INTO v_new_bal;

                        INSERT INTO public.loyalty_ledger_entries (
                            user_id, order_id, referral_id, entry_type, points_delta, balance_after, inr_value,
                            status, idempotency_key, description
                        ) VALUES (
                            v_referral.referee_user_id, NEW.id, v_referral.id, 'referral_bonus',
                            v_settings.referee_reward_points, v_new_bal,
                            FLOOR(v_settings.referee_reward_points::NUMERIC * COALESCE(v_settings.point_value_inr, 1))::BIGINT,
                            'completed', 'referral:referee:' || v_referral.id::TEXT,
                            'Welcome referral bonus unlocked for completing order ' || NEW.order_number
                        )
                        ON CONFLICT (idempotency_key) DO NOTHING;
                    END IF;

                    -- Credit Referrer
                    IF COALESCE(v_settings.referrer_reward_points, 0) > 0 THEN
                        v_ref_acc := public.ensure_loyalty_account(v_referral.referrer_user_id);
                        SELECT * INTO v_ref_acc FROM public.loyalty_accounts WHERE user_id = v_referral.referrer_user_id FOR UPDATE;

                        UPDATE public.loyalty_accounts
                        SET available_points = available_points + v_settings.referrer_reward_points,
                            lifetime_earned = lifetime_earned + v_settings.referrer_reward_points,
                            tier = public._compute_loyalty_tier(lifetime_earned + v_settings.referrer_reward_points),
                            updated_at = v_now
                        WHERE user_id = v_referral.referrer_user_id
                        RETURNING available_points INTO v_new_bal;

                        INSERT INTO public.loyalty_ledger_entries (
                            user_id, order_id, referral_id, entry_type, points_delta, balance_after, inr_value,
                            status, idempotency_key, description
                        ) VALUES (
                            v_referral.referrer_user_id, NEW.id, v_referral.id, 'referral_bonus',
                            v_settings.referrer_reward_points, v_new_bal,
                            FLOOR(v_settings.referrer_reward_points::NUMERIC * COALESCE(v_settings.point_value_inr, 1))::BIGINT,
                            'completed', 'referral:referrer:' || v_referral.id::TEXT,
                            'Referral reward earned from invited friend order ' || NEW.order_number
                        )
                        ON CONFLICT (idempotency_key) DO NOTHING;
                    END IF;
                END IF;
            END IF;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_sync_promos_and_loyalty ON public.orders;
CREATE CONSTRAINT TRIGGER trg_orders_sync_promos_and_loyalty
    AFTER UPDATE OF status ON public.orders
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public._sync_order_promos_and_loyalty_on_status();

-- ============================================================================
-- 5. UPGRADE record_seller_order_sale_atomic (PROMO & LOYALTY PLATFORM SUBSIDIES)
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
        v_subsidy := COALESCE(v_so.platform_coupon_subsidy, 0)::NUMERIC(14,2)
            + COALESCE(v_so.platform_promo_subsidy, 0)::NUMERIC(14,2)
            + COALESCE(v_so.platform_loyalty_subsidy, 0)::NUMERIC(14,2);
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
