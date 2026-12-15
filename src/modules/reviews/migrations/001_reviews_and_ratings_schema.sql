-- ============================================================================
-- DEEDA-MART: PHASE 10 - REVIEWS & RATINGS SCHEMA
-- Migration: 001_reviews_and_ratings_schema.sql
--
-- Features:
--   1. Materialized rating aggregates on `public.products` & `public.shops`
--   2. Verified-purchase `public.product_reviews` & `public.product_review_images`
--   3. Verified-purchase `public.shop_reviews` (overall, delivery, seller service, feedback)
--   4. Helpful votes (`public.review_helpful_votes`)
--   5. Review reporting (`public.review_reports`)
--   6. Immutable admin moderation audit log (`public.review_moderation_logs`)
--   7. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. EXTEND PRODUCTS WITH AGGREGATE RATING COLUMNS
-- ============================================================================
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS average_rating NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS review_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rating_breakdown JSONB NOT NULL DEFAULT '{"1":0,"2":0,"3":0,"4":0,"5":0}'::JSONB;

CREATE INDEX IF NOT EXISTS idx_products_average_rating
    ON public.products (average_rating DESC, review_count DESC);

-- ============================================================================
-- 2. EXTEND SHOPS WITH AGGREGATE RATING COLUMNS
-- ============================================================================
ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS average_rating NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS delivery_rating NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS service_rating NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS review_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_shops_average_rating
    ON public.shops (average_rating DESC, review_count DESC);

-- ============================================================================
-- 3. PRODUCT REVIEWS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.product_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID NOT NULL REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE RESTRICT,

    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    title TEXT,
    comment TEXT NOT NULL CHECK (LENGTH(TRIM(comment)) >= 5),

    is_verified_purchase BOOLEAN NOT NULL DEFAULT TRUE,
    is_edited BOOLEAN NOT NULL DEFAULT FALSE,
    edited_at TIMESTAMPTZ,

    helpful_count INTEGER NOT NULL DEFAULT 0 CHECK (helpful_count >= 0),
    report_count INTEGER NOT NULL DEFAULT 0 CHECK (report_count >= 0),

    moderation_status TEXT NOT NULL DEFAULT 'published'
        CHECK (moderation_status IN ('published', 'flagged', 'hidden', 'rejected')),
    moderation_reason TEXT,
    moderated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    moderated_at TIMESTAMPTZ,

    deleted_at TIMESTAMPTZ,
    deleted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_reviews_user_order_item
    ON public.product_reviews (user_id, order_item_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_product_reviews_product_status
    ON public.product_reviews (product_id, moderation_status, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_product_reviews_shop_id
    ON public.product_reviews (shop_id, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_product_reviews_user_id
    ON public.product_reviews (user_id, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_product_reviews_helpful
    ON public.product_reviews (product_id, helpful_count DESC, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_product_reviews_updated_at ON public.product_reviews;
CREATE TRIGGER trg_product_reviews_updated_at
    BEFORE UPDATE ON public.product_reviews
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. PRODUCT REVIEW IMAGES TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.product_review_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id UUID NOT NULL REFERENCES public.product_reviews(id) ON DELETE CASCADE,
    image_url TEXT NOT NULL,
    public_id TEXT,
    sort_order SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_review_images_review_id
    ON public.product_review_images (review_id, sort_order ASC);

-- ============================================================================
-- 5. SHOP REVIEWS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shop_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID NOT NULL REFERENCES public.seller_orders(id) ON DELETE RESTRICT,

    shop_rating SMALLINT NOT NULL CHECK (shop_rating BETWEEN 1 AND 5),
    delivery_rating SMALLINT NOT NULL CHECK (delivery_rating BETWEEN 1 AND 5),
    service_rating SMALLINT NOT NULL CHECK (service_rating BETWEEN 1 AND 5),
    feedback TEXT NOT NULL CHECK (LENGTH(TRIM(feedback)) >= 5),

    is_verified_purchase BOOLEAN NOT NULL DEFAULT TRUE,
    is_edited BOOLEAN NOT NULL DEFAULT FALSE,
    edited_at TIMESTAMPTZ,

    report_count INTEGER NOT NULL DEFAULT 0 CHECK (report_count >= 0),

    moderation_status TEXT NOT NULL DEFAULT 'published'
        CHECK (moderation_status IN ('published', 'flagged', 'hidden', 'rejected')),
    moderation_reason TEXT,
    moderated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    moderated_at TIMESTAMPTZ,

    deleted_at TIMESTAMPTZ,
    deleted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_reviews_user_seller_order
    ON public.shop_reviews (user_id, seller_order_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_shop_reviews_shop_status
    ON public.shop_reviews (shop_id, moderation_status, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_shop_reviews_user_id
    ON public.shop_reviews (user_id, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_shop_reviews_updated_at ON public.shop_reviews;
CREATE TRIGGER trg_shop_reviews_updated_at
    BEFORE UPDATE ON public.shop_reviews
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 6. REVIEW HELPFUL VOTES TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.review_helpful_votes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id UUID NOT NULL REFERENCES public.product_reviews(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_review_helpful_votes_review_user UNIQUE (review_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_review_helpful_votes_user
    ON public.review_helpful_votes (user_id);

-- ============================================================================
-- 7. REVIEW REPORTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.review_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_type TEXT NOT NULL CHECK (review_type IN ('product', 'shop')),
    product_review_id UUID REFERENCES public.product_reviews(id) ON DELETE CASCADE,
    shop_review_id UUID REFERENCES public.shop_reviews(id) ON DELETE CASCADE,
    reporter_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    reporter_role TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (
        reason IN ('spam', 'abusive', 'fake_review', 'irrelevant', 'inappropriate_image', 'other')
    ),
    details TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'reviewed_action_taken', 'dismissed')),
    reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    resolution_notes TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_review_reports_exclusive_target CHECK (
        (review_type = 'product' AND product_review_id IS NOT NULL AND shop_review_id IS NULL)
        OR
        (review_type = 'shop' AND shop_review_id IS NOT NULL AND product_review_id IS NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_review_reports_pending_product
    ON public.review_reports (product_review_id, reporter_id)
    WHERE review_type = 'product' AND status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS uq_review_reports_pending_shop
    ON public.review_reports (shop_review_id, reporter_id)
    WHERE review_type = 'shop' AND status = 'pending';

CREATE INDEX IF NOT EXISTS idx_review_reports_status_created
    ON public.review_reports (status, created_at DESC);

-- ============================================================================
-- 8. IMMUTABLE REVIEW MODERATION AUDIT LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.review_moderation_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_type TEXT NOT NULL CHECK (review_type IN ('product', 'shop')),
    review_id UUID NOT NULL,
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT,
    reason TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_review_moderation_logs_target
    ON public.review_moderation_logs (review_type, review_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_review_moderation_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Review moderation logs are append-only and immutable.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_review_moderation_logs_immutable ON public.review_moderation_logs;
CREATE TRIGGER trg_review_moderation_logs_immutable
    BEFORE UPDATE OR DELETE ON public.review_moderation_logs
    FOR EACH ROW EXECUTE FUNCTION public.prevent_review_moderation_log_mutation();

-- ============================================================================
-- 9. ZERO-TRUST ROW LEVEL SECURITY (API service_role ONLY)
-- ============================================================================
ALTER TABLE public.product_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_review_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_helpful_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_moderation_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.product_reviews FROM anon, authenticated;
REVOKE ALL ON public.product_review_images FROM anon, authenticated;
REVOKE ALL ON public.shop_reviews FROM anon, authenticated;
REVOKE ALL ON public.review_helpful_votes FROM anon, authenticated;
REVOKE ALL ON public.review_reports FROM anon, authenticated;
REVOKE ALL ON public.review_moderation_logs FROM anon, authenticated;

GRANT ALL ON public.product_reviews TO service_role;
GRANT ALL ON public.product_review_images TO service_role;
GRANT ALL ON public.shop_reviews TO service_role;
GRANT ALL ON public.review_helpful_votes TO service_role;
GRANT ALL ON public.review_reports TO service_role;
GRANT ALL ON public.review_moderation_logs TO service_role;
