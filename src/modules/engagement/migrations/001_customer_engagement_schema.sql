-- ============================================================================
-- DEEDA-MART: PHASE 11 - CUSTOMER ENGAGEMENT SCHEMA
-- Migration: 001_customer_engagement_schema.sql
--
-- Features:
--   1. Customer Wishlist (`public.wishlist_items`)
--   2. Recently Viewed Products (`public.recently_viewed_products`)
--   3. Product Availability & Price Drop Alert Subscriptions (`public.product_alert_subscriptions`)
--   4. Extend `public.notifications` and `public.notification_preferences` with 'alerts' category
--   5. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. WISHLIST ITEMS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.wishlist_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,

    added_price NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (added_price >= 0),
    notify_price_drop BOOLEAN NOT NULL DEFAULT TRUE,
    notify_back_in_stock BOOLEAN NOT NULL DEFAULT FALSE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_wishlist_items_user_product UNIQUE (user_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_wishlist_items_user_created
    ON public.wishlist_items (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_wishlist_items_product
    ON public.wishlist_items (product_id);

DROP TRIGGER IF EXISTS trg_wishlist_items_updated_at ON public.wishlist_items;
CREATE TRIGGER trg_wishlist_items_updated_at
    BEFORE UPDATE ON public.wishlist_items
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. RECENTLY VIEWED PRODUCTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.recently_viewed_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,

    view_count INTEGER NOT NULL DEFAULT 1 CHECK (view_count >= 1),
    viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_recently_viewed_user_product UNIQUE (user_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_recently_viewed_user_viewed_at
    ON public.recently_viewed_products (user_id, viewed_at DESC);

CREATE INDEX IF NOT EXISTS idx_recently_viewed_product
    ON public.recently_viewed_products (product_id);

-- ============================================================================
-- 3. PRODUCT ALERT SUBSCRIPTIONS TABLE (BACK-IN-STOCK & PRICE DROP)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.product_alert_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,

    alert_type TEXT NOT NULL CHECK (alert_type IN ('back_in_stock', 'price_drop')),
    target_price NUMERIC(10, 2) NULL CHECK (target_price IS NULL OR target_price > 0),
    baseline_price NUMERIC(10, 2) NULL CHECK (baseline_price IS NULL OR baseline_price >= 0),

    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'notified', 'cancelled')),

    last_notified_at TIMESTAMPTZ NULL,
    last_notified_price NUMERIC(10, 2) NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_alert_active
    ON public.product_alert_subscriptions (user_id, product_id, alert_type)
    WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_product_alert_dispatch
    ON public.product_alert_subscriptions (product_id, alert_type, status);

CREATE INDEX IF NOT EXISTS idx_product_alert_user_created
    ON public.product_alert_subscriptions (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_product_alert_subscriptions_updated_at ON public.product_alert_subscriptions;
CREATE TRIGGER trg_product_alert_subscriptions_updated_at
    BEFORE UPDATE ON public.product_alert_subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. EXTEND NOTIFICATION CATEGORIES WITH 'alerts'
-- ============================================================================
DO $$
DECLARE
    v_con RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'notifications') THEN
        FOR v_con IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'public.notifications'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%category%'
        LOOP
            EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS %I', v_con.conname);
        END LOOP;

        ALTER TABLE public.notifications
            ADD CONSTRAINT chk_notifications_category CHECK (
                category IN (
                    'orders',
                    'payments',
                    'refunds',
                    'returns',
                    'inventory',
                    'shops',
                    'disputes',
                    'platform',
                    'account',
                    'alerts'
                )
            );
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'notification_preferences') THEN
        FOR v_con IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'public.notification_preferences'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%category%'
        LOOP
            EXECUTE format('ALTER TABLE public.notification_preferences DROP CONSTRAINT IF EXISTS %I', v_con.conname);
        END LOOP;

        ALTER TABLE public.notification_preferences
            ADD CONSTRAINT chk_notification_preferences_category CHECK (
                category IN (
                    'orders',
                    'payments',
                    'refunds',
                    'returns',
                    'inventory',
                    'shops',
                    'disputes',
                    'platform',
                    'account',
                    'alerts'
                )
            );
    END IF;
END $$;

-- ============================================================================
-- 5. ZERO-TRUST ROW LEVEL SECURITY (API service_role ONLY)
-- ============================================================================
ALTER TABLE public.wishlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recently_viewed_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_alert_subscriptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.wishlist_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.recently_viewed_products FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.product_alert_subscriptions FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.wishlist_items TO service_role;
GRANT ALL ON public.recently_viewed_products TO service_role;
GRANT ALL ON public.product_alert_subscriptions TO service_role;
