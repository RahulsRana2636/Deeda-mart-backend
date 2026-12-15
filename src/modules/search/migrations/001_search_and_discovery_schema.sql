-- ============================================================================
-- DEEDA-MART: PHASE 14 - SEARCH, DISCOVERY & MARKETPLACE SCHEMA
-- Migration: 001_search_and_discovery_schema.sql
--
-- Features:
--   1. Enable pg_trgm extension for typo-tolerant & prefix matching
--   2. Weighted PostgreSQL Full-Text Search (tsvector) + trigger on public.products
--   3. Popularity score column & index for fast popularity sorting
--   4. GIN (tsvector + gin_trgm_ops) & partial B-tree search/facet indexes
--   5. Persistent user search history (public.search_history)
--   6. Search analytics event log (public.search_analytics_events)
--   7. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Ensure immutable effective selling price helper exists
CREATE OR REPLACE FUNCTION public._compute_effective_product_price(
    p_price NUMERIC,
    p_discount_price NUMERIC
)
RETURNS NUMERIC
LANGUAGE SQL
IMMUTABLE
AS $$
    SELECT CASE
        WHEN COALESCE(p_discount_price, 0) > 0 AND p_discount_price < COALESCE(p_price, 0)
            THEN ROUND(p_discount_price::NUMERIC, 2)
        ELSE ROUND(COALESCE(p_price, 0)::NUMERIC, 2)
    END;
$$;

-- ============================================================================
-- 1. EXTEND PRODUCTS WITH SEARCH VECTOR & POPULARITY SCORE
-- ============================================================================
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS search_vector TSVECTOR,
    ADD COLUMN IF NOT EXISTS popularity_score NUMERIC(12, 2) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.trg_products_search_vector_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.search_vector :=
        setweight(to_tsvector('english', COALESCE(NEW.name, '')), 'A') ||
        setweight(to_tsvector('simple', COALESCE(NEW.sku, '')), 'A') ||
        setweight(to_tsvector('english', COALESCE(NEW.brand, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(NEW.category, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(NEW.description, '')), 'C');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_search_vector ON public.products;
CREATE TRIGGER trg_products_search_vector
    BEFORE INSERT OR UPDATE OF name, sku, brand, category, description
    ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.trg_products_search_vector_fn();

-- Backfill search_vector for existing products
UPDATE public.products
SET search_vector =
    setweight(to_tsvector('english', COALESCE(name, '')), 'A') ||
    setweight(to_tsvector('simple', COALESCE(sku, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(brand, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(category, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(description, '')), 'C')
WHERE search_vector IS NULL;

-- ============================================================================
-- 2. POSTGRESQL SEARCH & FACET INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_products_search_vector
    ON public.products USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_products_name_trgm
    ON public.products USING GIN (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_brand_trgm
    ON public.products USING GIN (brand gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_category_trgm
    ON public.products USING GIN (category gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_shops_name_trgm
    ON public.shops USING GIN (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_active_popularity
    ON public.products (popularity_score DESC, average_rating DESC, created_at DESC)
    WHERE COALESCE(is_deleted, FALSE) = FALSE AND moderation_status = 'approved';

CREATE INDEX IF NOT EXISTS idx_products_active_effective_price
    ON public.products (public._compute_effective_product_price(price, discount_price))
    WHERE COALESCE(is_deleted, FALSE) = FALSE AND moderation_status = 'approved';

CREATE INDEX IF NOT EXISTS idx_products_active_facets
    ON public.products (category_id, brand_id, shop_id, availability)
    WHERE COALESCE(is_deleted, FALSE) = FALSE AND moderation_status = 'approved';

-- ============================================================================
-- 3. USER SEARCH HISTORY TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.search_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    query TEXT NOT NULL CHECK (LENGTH(TRIM(query)) > 0),
    normalized_query TEXT NOT NULL CHECK (LENGTH(TRIM(normalized_query)) > 0),
    filters_snapshot JSONB NOT NULL DEFAULT '{}'::JSONB,
    results_count INTEGER NOT NULL DEFAULT 0 CHECK (results_count >= 0),
    search_count INTEGER NOT NULL DEFAULT 1 CHECK (search_count >= 1),
    last_searched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_search_history_user_query UNIQUE (user_id, normalized_query)
);

CREATE INDEX IF NOT EXISTS idx_search_history_user_recent
    ON public.search_history (user_id, last_searched_at DESC);

-- ============================================================================
-- 4. SEARCH ANALYTICS EVENTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.search_analytics_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
    session_id TEXT NULL,
    query TEXT NOT NULL DEFAULT '',
    normalized_query TEXT NOT NULL DEFAULT '',
    filters_used JSONB NOT NULL DEFAULT '{}'::JSONB,
    sort_by TEXT NOT NULL DEFAULT 'relevance',
    results_count INTEGER NOT NULL DEFAULT 0 CHECK (results_count >= 0),
    zero_results BOOLEAN NOT NULL DEFAULT FALSE,
    clicked_product_id UUID NULL REFERENCES public.products(id) ON DELETE SET NULL,
    click_position INTEGER NULL CHECK (click_position IS NULL OR click_position >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_analytics_created_at
    ON public.search_analytics_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_search_analytics_normalized_query
    ON public.search_analytics_events (normalized_query, created_at DESC)
    WHERE normalized_query <> '';

CREATE INDEX IF NOT EXISTS idx_search_analytics_zero_results
    ON public.search_analytics_events (created_at DESC, normalized_query)
    WHERE zero_results = TRUE AND normalized_query <> '';

-- ============================================================================
-- 5. ZERO-TRUST ROW LEVEL SECURITY (API service_role ONLY)
-- ============================================================================
ALTER TABLE public.search_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_analytics_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.search_history FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.search_analytics_events FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.search_history TO service_role;
GRANT ALL ON public.search_analytics_events TO service_role;
