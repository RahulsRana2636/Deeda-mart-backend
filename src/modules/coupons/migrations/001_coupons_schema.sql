-- ============================================================================
-- DEEDA-MART: PHASE 11 - DISCOUNTS & COUPONS SCHEMA
-- Migration: 001_coupons_schema.sql
--
-- Features:
--   1. Coupons master table (`public.coupons`) supporting:
--      - Fixed amount & Percentage discounts
--      - Minimum order value & Maximum discount cap
--      - Start & Expiry dates
--      - Global & Per-user usage limits
--      - First-order only & User-specific coupons
--      - Shop-specific (seller-funded) & Platform-wide (platform-subsidized)
--   2. User allowlist for user-specific coupons (`public.coupon_allowed_users`)
--   3. Coupon redemptions audit & concurrency ledger (`public.coupon_redemptions`)
--   4. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.normalize_and_validate_coupon()
RETURNS TRIGGER AS $$
BEGIN
    NEW.code := UPPER(TRIM(COALESCE(NEW.code, '')));

    IF NEW.code !~ '^[A-Z0-9_-]{3,32}$' THEN
        RAISE EXCEPTION 'INVALID_COUPON_CODE: Coupon code must be 3-32 uppercase alphanumeric, underscore, or hyphen characters.';
    END IF;

    IF NEW.scope = 'platform' THEN
        NEW.shop_id := NULL;
        NEW.funded_by := 'platform';
    ELSIF NEW.scope = 'shop' THEN
        IF NEW.shop_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_COUPON_SCOPE: Shop-specific coupons require a valid shop_id.';
        END IF;
        NEW.funded_by := 'seller';
    END IF;

    IF NEW.discount_type = 'fixed' THEN
        NEW.max_discount_amount := NULL;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. COUPONS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.coupons (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(32) NOT NULL,
    title TEXT NOT NULL,
    description TEXT,

    scope TEXT NOT NULL CHECK (scope IN ('platform', 'shop')),
    shop_id UUID NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    funded_by TEXT NOT NULL DEFAULT 'platform' CHECK (funded_by IN ('platform', 'seller')),

    discount_type TEXT NOT NULL CHECK (discount_type IN ('fixed', 'percentage')),
    discount_value NUMERIC(12, 2) NOT NULL CHECK (discount_value > 0),

    min_order_value BIGINT NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
    max_discount_amount BIGINT NULL CHECK (max_discount_amount IS NULL OR max_discount_amount > 0),

    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NULL,

    usage_limit_total INTEGER NULL CHECK (usage_limit_total IS NULL OR usage_limit_total > 0),
    usage_limit_per_user INTEGER NULL CHECK (usage_limit_per_user IS NULL OR usage_limit_per_user > 0),
    usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),

    first_order_only BOOLEAN NOT NULL DEFAULT FALSE,
    is_user_specific BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_public BOOLEAN NOT NULL DEFAULT TRUE,

    created_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_by_role TEXT NOT NULL DEFAULT 'admin' CHECK (created_by_role IN ('admin', 'shopkeeper')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_coupons_code UNIQUE (code),
    CONSTRAINT chk_coupons_code_format CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
    CONSTRAINT chk_coupons_scope_consistency CHECK (
        (scope = 'platform' AND shop_id IS NULL AND funded_by = 'platform') OR
        (scope = 'shop' AND shop_id IS NOT NULL AND funded_by = 'seller')
    ),
    CONSTRAINT chk_coupons_percentage_bounds CHECK (
        discount_type <> 'percentage' OR (discount_value > 0 AND discount_value <= 100)
    ),
    CONSTRAINT chk_coupons_validity_window CHECK (
        expires_at IS NULL OR expires_at > starts_at
    )
);

CREATE INDEX IF NOT EXISTS idx_coupons_active_scope
    ON public.coupons (is_active, scope, starts_at, expires_at);

CREATE INDEX IF NOT EXISTS idx_coupons_shop_id
    ON public.coupons (shop_id)
    WHERE shop_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_coupons_created_at
    ON public.coupons (created_at DESC);

DROP TRIGGER IF EXISTS trg_coupons_normalize ON public.coupons;
CREATE TRIGGER trg_coupons_normalize
    BEFORE INSERT OR UPDATE ON public.coupons
    FOR EACH ROW EXECUTE FUNCTION public.normalize_and_validate_coupon();

DROP TRIGGER IF EXISTS trg_coupons_updated_at ON public.coupons;
CREATE TRIGGER trg_coupons_updated_at
    BEFORE UPDATE ON public.coupons
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. USER-SPECIFIC COUPON ALLOWLIST
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.coupon_allowed_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_coupon_allowed_users UNIQUE (coupon_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_coupon_allowed_users_user
    ON public.coupon_allowed_users (user_id, coupon_id);

-- ============================================================================
-- 3. COUPON REDEMPTIONS LEDGER
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,

    coupon_code_snapshot VARCHAR(32) NOT NULL,
    scope_snapshot TEXT NOT NULL CHECK (scope_snapshot IN ('platform', 'shop')),
    funded_by_snapshot TEXT NOT NULL CHECK (funded_by_snapshot IN ('platform', 'seller')),
    shop_id_snapshot UUID NULL,
    discount_type_snapshot TEXT NOT NULL CHECK (discount_type_snapshot IN ('fixed', 'percentage')),
    discount_value_snapshot NUMERIC(12, 2) NOT NULL CHECK (discount_value_snapshot > 0),

    eligible_subtotal_amount BIGINT NOT NULL CHECK (eligible_subtotal_amount >= 0),
    discount_amount BIGINT NOT NULL CHECK (discount_amount >= 0),

    status TEXT NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'redeemed', 'released')),

    reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    redeemed_at TIMESTAMPTZ NULL,
    released_at TIMESTAMPTZ NULL,
    release_reason TEXT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_coupon_redemptions_order UNIQUE (order_id)
);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_user_status
    ON public.coupon_redemptions (coupon_id, user_id, status);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user
    ON public.coupon_redemptions (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_coupon_redemptions_updated_at ON public.coupon_redemptions;
CREATE TRIGGER trg_coupon_redemptions_updated_at
    BEFORE UPDATE ON public.coupon_redemptions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. ZERO-TRUST RLS (SERVICE_ROLE ONLY)
-- ============================================================================
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_allowed_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.coupons FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.coupon_allowed_users FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.coupon_redemptions FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.coupons TO service_role;
GRANT ALL ON public.coupon_allowed_users TO service_role;
GRANT ALL ON public.coupon_redemptions TO service_role;
