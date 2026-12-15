-- ============================================================================
-- DEEDA-MART: PHASE 11 PART 2 - PROMOTIONS SCHEMA
-- Migration: 001_promotions_schema.sql
--
-- Features:
--   1. Unified promotions engine (`public.promotions`) supporting:
--      - Flash sales (`flash_sale`)
--      - Festival campaigns (`festival_campaign`)
--      - Shop promotions (`shop_promotion`)
--      - Product offers (`product_offer`, incl. percentage, fixed & buy_x_get_y)
--      - Bulk purchase discounts (`bulk_discount`, quantity-tiered)
--   2. Target mapping tables:
--      - `public.promotion_products` (with flash_stock_limit & flash_sold_count)
--      - `public.promotion_categories`
--      - `public.promotion_shops`
--      - `public.promotion_bulk_tiers`
--   3. Concurrency & per-user limit ledger (`public.promotion_redemptions`)
--   4. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.normalize_and_validate_promotion()
RETURNS TRIGGER AS $$
BEGIN
    NEW.title := TRIM(COALESCE(NEW.title, ''));
    IF NEW.title = '' THEN
        RAISE EXCEPTION 'INVALID_PROMOTION_TITLE: Promotion title is required.';
    END IF;

    IF NEW.slug IS NOT NULL THEN
        NEW.slug := LOWER(REGEXP_REPLACE(TRIM(NEW.slug), '[^a-zA-Z0-9_-]+', '-', 'g'));
        NEW.slug := NULLIF(TRIM(BOTH '-' FROM NEW.slug), '');
    END IF;

    IF NEW.promo_type = 'festival_campaign' THEN
        NEW.scope := 'platform';
        NEW.shop_id := NULL;
        NEW.funded_by := 'platform';
    ELSIF NEW.promo_type = 'shop_promotion' THEN
        NEW.scope := 'shop';
        IF NEW.shop_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_PROMOTION_SCOPE: Shop promotions require a valid shop_id.';
        END IF;
        NEW.funded_by := 'seller';
    ELSIF NEW.scope = 'platform' THEN
        NEW.shop_id := NULL;
        NEW.funded_by := 'platform';
    ELSIF NEW.scope = 'shop' THEN
        IF NEW.shop_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_PROMOTION_SCOPE: Shop-scoped promotions require a valid shop_id.';
        END IF;
        NEW.funded_by := 'seller';
    END IF;

    IF NEW.discount_type = 'fixed' THEN
        NEW.max_discount_amount := NULL;
    END IF;

    IF NEW.discount_type IN ('percentage', 'fixed') THEN
        IF NEW.discount_value IS NULL OR NEW.discount_value <= 0 THEN
            RAISE EXCEPTION 'INVALID_PROMOTION_DISCOUNT: discount_value must be greater than 0.';
        END IF;
        IF NEW.discount_type = 'percentage' AND NEW.discount_value > 100 THEN
            RAISE EXCEPTION 'INVALID_PROMOTION_DISCOUNT: Percentage discount cannot exceed 100.';
        END IF;
    ELSIF NEW.discount_type = 'buy_x_get_y' THEN
        IF COALESCE(NEW.buy_quantity, 0) < 1 OR COALESCE(NEW.get_quantity, 0) < 1 THEN
            RAISE EXCEPTION 'INVALID_BOGO_RULE: buy_quantity and get_quantity must be >= 1.';
        END IF;
        NEW.get_discount_percent := COALESCE(NEW.get_discount_percent, 100);
        IF NEW.get_discount_percent <= 0 OR NEW.get_discount_percent > 100 THEN
            RAISE EXCEPTION 'INVALID_BOGO_RULE: get_discount_percent must be between 0 and 100.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. PROMOTIONS MASTER TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.promotions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    slug TEXT NULL,
    description TEXT NULL,
    badge_text VARCHAR(40) NULL,

    promo_type TEXT NOT NULL CHECK (
        promo_type IN (
            'flash_sale',
            'festival_campaign',
            'shop_promotion',
            'product_offer',
            'bulk_discount'
        )
    ),
    scope TEXT NOT NULL CHECK (scope IN ('platform', 'shop')),
    shop_id UUID NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    funded_by TEXT NOT NULL DEFAULT 'platform' CHECK (funded_by IN ('platform', 'seller')),

    target_type TEXT NOT NULL DEFAULT 'all' CHECK (
        target_type IN ('all', 'categories', 'shops', 'products')
    ),

    discount_type TEXT NOT NULL CHECK (
        discount_type IN ('percentage', 'fixed', 'buy_x_get_y', 'tiered')
    ),
    discount_value NUMERIC(12, 2) NULL,
    min_order_value BIGINT NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
    max_discount_amount BIGINT NULL CHECK (max_discount_amount IS NULL OR max_discount_amount > 0),

    -- Buy X Get Y rules (for product_offer / flash_sale)
    buy_quantity INTEGER NULL CHECK (buy_quantity IS NULL OR buy_quantity >= 1),
    get_quantity INTEGER NULL CHECK (get_quantity IS NULL OR get_quantity >= 1),
    get_discount_percent NUMERIC(5, 2) NULL CHECK (
        get_discount_percent IS NULL OR (get_discount_percent > 0 AND get_discount_percent <= 100)
    ),

    -- Limits & Stacking
    max_qty_per_user INTEGER NULL CHECK (max_qty_per_user IS NULL OR max_qty_per_user >= 1),
    is_stackable BOOLEAN NOT NULL DEFAULT FALSE,
    allow_coupon_stacking BOOLEAN NOT NULL DEFAULT TRUE,
    priority INTEGER NOT NULL DEFAULT 100,

    -- Schedule
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    -- Campaign / Storefront Presentation
    banner_title TEXT NULL,
    banner_subtitle TEXT NULL,
    banner_image_url TEXT NULL,
    theme_color VARCHAR(32) NULL,

    created_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_by_role TEXT NOT NULL DEFAULT 'admin' CHECK (created_by_role IN ('admin', 'shopkeeper')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_promotions_slug UNIQUE (slug),
    CONSTRAINT chk_promotions_scope_consistency CHECK (
        (scope = 'platform' AND shop_id IS NULL AND funded_by = 'platform') OR
        (scope = 'shop' AND shop_id IS NOT NULL AND funded_by = 'seller')
    ),
    CONSTRAINT chk_promotions_validity_window CHECK (
        expires_at IS NULL OR expires_at > starts_at
    )
);

CREATE INDEX IF NOT EXISTS idx_promotions_active_window
    ON public.promotions (is_active, promo_type, starts_at, expires_at);

CREATE INDEX IF NOT EXISTS idx_promotions_shop_id
    ON public.promotions (shop_id)
    WHERE shop_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_promotions_priority
    ON public.promotions (priority ASC, created_at DESC);

DROP TRIGGER IF EXISTS trg_promotions_normalize ON public.promotions;
CREATE TRIGGER trg_promotions_normalize
    BEFORE INSERT OR UPDATE ON public.promotions
    FOR EACH ROW EXECUTE FUNCTION public.normalize_and_validate_promotion();

DROP TRIGGER IF EXISTS trg_promotions_updated_at ON public.promotions;
CREATE TRIGGER trg_promotions_updated_at
    BEFORE UPDATE ON public.promotions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. TARGETING & TIER TABLES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.promotion_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    promotion_id UUID NOT NULL REFERENCES public.promotions(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,

    override_discount_type TEXT NULL CHECK (
        override_discount_type IS NULL OR override_discount_type IN ('percentage', 'fixed')
    ),
    override_discount_value NUMERIC(12, 2) NULL CHECK (
        override_discount_value IS NULL OR override_discount_value > 0
    ),
    flash_stock_limit INTEGER NULL CHECK (flash_stock_limit IS NULL OR flash_stock_limit >= 1),
    flash_sold_count INTEGER NOT NULL DEFAULT 0 CHECK (flash_sold_count >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_promotion_products UNIQUE (promotion_id, product_id),
    CONSTRAINT chk_promotion_products_flash_stock CHECK (
        flash_stock_limit IS NULL OR flash_sold_count <= flash_stock_limit
    )
);

CREATE INDEX IF NOT EXISTS idx_promotion_products_product
    ON public.promotion_products (product_id, promotion_id);

DROP TRIGGER IF EXISTS trg_promotion_products_updated_at ON public.promotion_products;
CREATE TRIGGER trg_promotion_products_updated_at
    BEFORE UPDATE ON public.promotion_products
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.promotion_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    promotion_id UUID NOT NULL REFERENCES public.promotions(id) ON DELETE CASCADE,
    category_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_promotion_categories UNIQUE (promotion_id, category_name)
);

CREATE INDEX IF NOT EXISTS idx_promotion_categories_name
    ON public.promotion_categories (LOWER(category_name), promotion_id);

CREATE TABLE IF NOT EXISTS public.promotion_shops (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    promotion_id UUID NOT NULL REFERENCES public.promotions(id) ON DELETE CASCADE,
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_promotion_shops UNIQUE (promotion_id, shop_id)
);

CREATE INDEX IF NOT EXISTS idx_promotion_shops_shop
    ON public.promotion_shops (shop_id, promotion_id);

CREATE TABLE IF NOT EXISTS public.promotion_bulk_tiers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    promotion_id UUID NOT NULL REFERENCES public.promotions(id) ON DELETE CASCADE,
    min_quantity INTEGER NOT NULL CHECK (min_quantity >= 2),
    discount_type TEXT NOT NULL CHECK (
        discount_type IN ('percentage', 'fixed_per_unit', 'fixed_total')
    ),
    discount_value NUMERIC(12, 2) NOT NULL CHECK (discount_value > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_promotion_bulk_tiers UNIQUE (promotion_id, min_quantity),
    CONSTRAINT chk_promotion_bulk_pct CHECK (
        discount_type <> 'percentage' OR (discount_value > 0 AND discount_value <= 100)
    )
);

CREATE INDEX IF NOT EXISTS idx_promotion_bulk_tiers_promo
    ON public.promotion_bulk_tiers (promotion_id, min_quantity DESC);

-- ============================================================================
-- 3. PROMOTION REDEMPTIONS LEDGER (PER-USER CAPS & FLASH SALE RESERVATIONS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.promotion_redemptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    promotion_id UUID NOT NULL REFERENCES public.promotions(id) ON DELETE RESTRICT,
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    product_id UUID NULL REFERENCES public.products(id) ON DELETE SET NULL,

    promo_type_snapshot TEXT NOT NULL,
    funded_by_snapshot TEXT NOT NULL CHECK (funded_by_snapshot IN ('platform', 'seller')),
    quantity_applied INTEGER NOT NULL DEFAULT 1 CHECK (quantity_applied >= 1),
    discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),

    status TEXT NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'redeemed', 'released')),

    reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    redeemed_at TIMESTAMPTZ NULL,
    released_at TIMESTAMPTZ NULL,
    release_reason TEXT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promotion_redemptions_order
    ON public.promotion_redemptions (order_id);

CREATE INDEX IF NOT EXISTS idx_promotion_redemptions_user_promo
    ON public.promotion_redemptions (promotion_id, user_id, product_id, status);

DROP TRIGGER IF EXISTS trg_promotion_redemptions_updated_at ON public.promotion_redemptions;
CREATE TRIGGER trg_promotion_redemptions_updated_at
    BEFORE UPDATE ON public.promotion_redemptions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. ZERO-TRUST RLS (SERVICE_ROLE ONLY)
-- ============================================================================
ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_bulk_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_redemptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.promotions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.promotion_products FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.promotion_categories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.promotion_shops FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.promotion_bulk_tiers FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.promotion_redemptions FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.promotions TO service_role;
GRANT ALL ON public.promotion_products TO service_role;
GRANT ALL ON public.promotion_categories TO service_role;
GRANT ALL ON public.promotion_shops TO service_role;
GRANT ALL ON public.promotion_bulk_tiers TO service_role;
GRANT ALL ON public.promotion_redemptions TO service_role;
