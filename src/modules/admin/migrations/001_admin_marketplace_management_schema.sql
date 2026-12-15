-- ============================================================================
-- DEEDA-MART: PHASE 13 - ADMIN MARKETPLACE MANAGEMENT SCHEMA
-- Migration: 001_admin_marketplace_management_schema.sql
--
-- Features:
--   1. Extend public.users with account status & suspension audit fields
--   2. Create public.categories (hierarchical taxonomy + default commission/GST)
--   3. Create public.brands (verified brand registry + backfill from products)
--   4. Extend public.shops with KYC verification workflow + shop_verification_logs
--   5. Extend public.products with moderation workflow + product_moderation_logs
--   6. Create public.platform_settings (singleton) + platform_settings_audit_logs
--   7. Create immutable public.admin_audit_logs for platform governance
--   8. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. EXTEND USERS (Account Status & Suspension Tracking)
-- ============================================================================
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
    ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS suspended_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_status') THEN
        ALTER TABLE public.users
            ADD CONSTRAINT chk_users_status
            CHECK (status IN ('active', 'suspended', 'banned'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_role_status
    ON public.users (role, status);

-- ============================================================================
-- 2. CATEGORIES TABLE (Hierarchical Marketplace Taxonomy)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(120) NOT NULL,
    description TEXT,
    parent_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    icon VARCHAR(60),
    image_url TEXT,
    default_commission_rate_bps INTEGER CHECK (
        default_commission_rate_bps IS NULL OR
        (default_commission_rate_bps >= 0 AND default_commission_rate_bps <= 10000)
    ),
    default_gst_rate NUMERIC(5, 2) CHECK (
        default_gst_rate IS NULL OR
        default_gst_rate IN (0, 0.25, 3, 5, 12, 18, 28)
    ),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_categories_slug UNIQUE (slug),
    CONSTRAINT chk_categories_not_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_name_lower
    ON public.categories (LOWER(TRIM(name)));

CREATE INDEX IF NOT EXISTS idx_categories_parent_sort
    ON public.categories (parent_id, sort_order, name);

DROP TRIGGER IF EXISTS trg_categories_updated_at ON public.categories;
CREATE TRIGGER trg_categories_updated_at
    BEFORE UPDATE ON public.categories
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Seed core marketplace categories idempotently
INSERT INTO public.categories (name, slug, description, icon, sort_order, is_active)
VALUES
    ('Electronics', 'electronics', 'Consumer electronics, gadgets, audio, and accessories', 'Cpu', 1, TRUE),
    ('Fashion', 'fashion', 'Apparel, footwear, watches, and lifestyle accessories', 'Shirt', 2, TRUE),
    ('Grocery', 'grocery', 'Daily essentials, staples, packaged foods, and beverages', 'ShoppingBasket', 3, TRUE),
    ('Beauty', 'beauty', 'Skincare, cosmetics, grooming, and personal care', 'Sparkles', 4, TRUE),
    ('Home & Garden', 'home-garden', 'Furniture, decor, kitchenware, and outdoor supplies', 'Home', 5, TRUE),
    ('Automotive', 'automotive', 'Vehicle accessories, tools, oils, and spare parts', 'Car', 6, TRUE)
ON CONFLICT (slug) DO NOTHING;

-- Backfill any existing categories referenced by products or shops
INSERT INTO public.categories (name, slug, is_active)
SELECT DISTINCT
    TRIM(src.category) AS name,
    LOWER(REGEXP_REPLACE(REGEXP_REPLACE(TRIM(src.category), '[^a-zA-Z0-9]+', '-', 'g'), '(^-|-$)', '', 'g')) AS slug,
    TRUE
FROM (
    SELECT category FROM public.products WHERE category IS NOT NULL AND TRIM(category) <> ''
    UNION
    SELECT category FROM public.shops WHERE category IS NOT NULL AND TRIM(category) <> ''
) src
WHERE NOT EXISTS (
    SELECT 1 FROM public.categories c WHERE LOWER(TRIM(c.name)) = LOWER(TRIM(src.category))
)
ON CONFLICT (slug) DO NOTHING;

-- ============================================================================
-- 3. BRANDS TABLE (Verified Brand Registry)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.brands (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL,
    slug VARCHAR(170) NOT NULL,
    description TEXT,
    logo_url TEXT,
    website_url TEXT,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_brands_slug UNIQUE (slug)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_brands_name_lower
    ON public.brands (LOWER(TRIM(name)));

DROP TRIGGER IF EXISTS trg_brands_updated_at ON public.brands;
CREATE TRIGGER trg_brands_updated_at
    BEFORE UPDATE ON public.brands
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Backfill distinct brands from existing products
INSERT INTO public.brands (name, slug, is_verified, is_active)
SELECT DISTINCT
    TRIM(p.brand) AS name,
    LOWER(REGEXP_REPLACE(REGEXP_REPLACE(TRIM(p.brand), '[^a-zA-Z0-9]+', '-', 'g'), '(^-|-$)', '', 'g')) AS slug,
    TRUE,
    TRUE
FROM public.products p
WHERE p.brand IS NOT NULL
  AND TRIM(p.brand) <> ''
  AND LOWER(REGEXP_REPLACE(REGEXP_REPLACE(TRIM(p.brand), '[^a-zA-Z0-9]+', '-', 'g'), '(^-|-$)', '', 'g')) <> ''
  AND NOT EXISTS (
      SELECT 1 FROM public.brands b WHERE LOWER(TRIM(b.name)) = LOWER(TRIM(p.brand))
  )
ON CONFLICT (slug) DO NOTHING;

-- ============================================================================
-- 4. EXTEND SHOPS WITH VERIFICATION & KYC AUDIT TRAIL
-- ============================================================================
ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS verification_notes TEXT,
    ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
    ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS kyc_documents JSONB NOT NULL DEFAULT '[]'::JSONB;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shops_verification_status') THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_verification_status
            CHECK (verification_status IN ('pending', 'under_review', 'verified', 'rejected', 'suspended'));
    END IF;
END $$;

-- Backfill existing shops so active storefronts remain operational on rollout
UPDATE public.shops
SET
    verification_status = CASE WHEN COALESCE(is_active, TRUE) THEN 'verified' ELSE 'suspended' END,
    verified_at = CASE WHEN COALESCE(is_active, TRUE) AND verified_at IS NULL THEN NOW() ELSE verified_at END
WHERE verification_status = 'pending' AND created_at < NOW() - INTERVAL '1 minute';

UPDATE public.shops s
SET category_id = c.id
FROM public.categories c
WHERE s.category_id IS NULL
  AND s.category IS NOT NULL
  AND LOWER(TRIM(s.category)) = LOWER(TRIM(c.name));

CREATE INDEX IF NOT EXISTS idx_shops_verification_status
    ON public.shops (verification_status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.shop_verification_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    notes TEXT,
    reason TEXT,
    kyc_snapshot JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shop_verification_logs_shop
    ON public.shop_verification_logs (shop_id, created_at DESC);

-- ============================================================================
-- 5. EXTEND PRODUCTS WITH MODERATION & NORMALIZED TAXONOMY LINKS
-- ============================================================================
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS brand_id UUID REFERENCES public.brands(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS moderation_notes TEXT,
    ADD COLUMN IF NOT EXISTS moderated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_moderation_status') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_moderation_status
            CHECK (moderation_status IN ('pending', 'approved', 'rejected', 'flagged'));
    END IF;
END $$;

UPDATE public.products p
SET category_id = c.id
FROM public.categories c
WHERE p.category_id IS NULL
  AND p.category IS NOT NULL
  AND LOWER(TRIM(p.category)) = LOWER(TRIM(c.name));

UPDATE public.products p
SET brand_id = b.id
FROM public.brands b
WHERE p.brand_id IS NULL
  AND p.brand IS NOT NULL
  AND LOWER(TRIM(p.brand)) = LOWER(TRIM(b.name));

CREATE INDEX IF NOT EXISTS idx_products_moderation_status
    ON public.products (moderation_status, is_deleted, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_category_id
    ON public.products (category_id)
    WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_products_brand_id
    ON public.products (brand_id)
    WHERE brand_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.product_moderation_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reason TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_moderation_logs_product
    ON public.product_moderation_logs (product_id, created_at DESC);

-- ============================================================================
-- 6. PLATFORM SETTINGS (SINGLETON) & AUDIT LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    platform_name TEXT NOT NULL DEFAULT 'Deeda-Mart',
    tagline TEXT NOT NULL DEFAULT 'Multi-Vendor Digital Marketplace',
    support_email TEXT NOT NULL DEFAULT 'support@deedamart.com',
    support_phone TEXT NOT NULL DEFAULT '+91-8000000000',
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',

    require_shop_verification BOOLEAN NOT NULL DEFAULT TRUE,
    require_product_approval BOOLEAN NOT NULL DEFAULT FALSE,
    auto_approve_verified_shop_products BOOLEAN NOT NULL DEFAULT TRUE,

    cod_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    min_order_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
    default_shipping_fee NUMERIC(10, 2) NOT NULL DEFAULT 50 CHECK (default_shipping_fee >= 0),
    free_shipping_threshold NUMERIC(12, 2) NOT NULL DEFAULT 999 CHECK (free_shipping_threshold >= 0),
    default_return_window_days INTEGER NOT NULL DEFAULT 7 CHECK (default_return_window_days >= 0),
    order_auto_cancel_minutes INTEGER NOT NULL DEFAULT 30 CHECK (order_auto_cancel_minutes >= 5),
    gst_enabled BOOLEAN NOT NULL DEFAULT TRUE,

    maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
    maintenance_message TEXT NOT NULL DEFAULT 'We are performing scheduled maintenance. Please check back shortly.',
    allow_new_registrations BOOLEAN NOT NULL DEFAULT TRUE,
    allow_seller_onboarding BOOLEAN NOT NULL DEFAULT TRUE,
    coupons_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    loyalty_enabled BOOLEAN NOT NULL DEFAULT TRUE,

    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_platform_settings_updated_at ON public.platform_settings;
CREATE TRIGGER trg_platform_settings_updated_at
    BEFORE UPDATE ON public.platform_settings
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.platform_settings_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    changed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    previous_values JSONB NOT NULL DEFAULT '{}'::JSONB,
    new_values JSONB NOT NULL DEFAULT '{}'::JSONB,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_settings_audit_created
    ON public.platform_settings_audit_logs (created_at DESC);

-- ============================================================================
-- 7. CENTRALIZED ADMIN AUDIT LOGS (IMMUTABLE)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    module TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    previous_state JSONB,
    new_state JSONB,
    reason TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_module_created
    ON public.admin_audit_logs (module, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_entity
    ON public.admin_audit_logs (entity_type, entity_id, created_at DESC);

-- ============================================================================
-- 8. ZERO-TRUST SUPABASE RLS
-- ============================================================================
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_verification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_moderation_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.categories,
    public.brands,
    public.shop_verification_logs,
    public.product_moderation_logs,
    public.platform_settings,
    public.platform_settings_audit_logs,
    public.admin_audit_logs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.categories,
    public.brands,
    public.shop_verification_logs,
    public.product_moderation_logs,
    public.platform_settings,
    public.platform_settings_audit_logs,
    public.admin_audit_logs
TO service_role;
