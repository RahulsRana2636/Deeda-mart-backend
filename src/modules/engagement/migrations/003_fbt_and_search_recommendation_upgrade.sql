-- ============================================================================
-- DEEDA-MART: PHASE 14 - FREQUENTLY BOUGHT TOGETHER & SEARCH RECOMMENDATION UPGRADE
-- Migration: 003_fbt_and_search_recommendation_upgrade.sql
--
-- Features:
--   1. Dedicated `get_frequently_bought_together` RPC using order co-occurrence
--      confidence & complementary same-shop/category fallback
--   2. Upgrade `get_recommended_products` to incorporate `public.search_history`
--      category/brand affinity signals alongside wishlist, views & orders
-- ============================================================================

-- ============================================================================
-- 1. DEDICATED FREQUENTLY BOUGHT TOGETHER RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_frequently_bought_together(
    p_product_id UUID,
    p_limit INTEGER DEFAULT 4
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 4), 8));
    v_target RECORD;
    v_target_orders INTEGER := 0;
    v_result JSONB := '[]'::JSONB;
BEGIN
    SELECT
        p.id,
        p.category,
        p.brand,
        p.shop_id,
        p.price,
        p.discount_price
    INTO v_target
    FROM public.products p
    WHERE p.id = p_product_id
      AND COALESCE(p.is_deleted, FALSE) = FALSE;

    IF NOT FOUND THEN
        RETURN '[]'::JSONB;
    END IF;

    SELECT COUNT(DISTINCT so.order_id)::INTEGER
    INTO v_target_orders
    FROM public.order_items oi
    JOIN public.seller_orders so ON so.id = oi.seller_order_id
    JOIN public.orders o ON o.id = so.order_id
    WHERE oi.product_id = p_product_id
      AND so.status NOT IN ('cancelled', 'rejected')
      AND o.status NOT IN ('cancelled', 'payment_failed', 'pending_payment');

    WITH co_purchases AS (
        SELECT
            oi2.product_id,
            COUNT(DISTINCT so2.order_id)::INTEGER AS co_count
        FROM public.order_items oi1
        JOIN public.seller_orders so1 ON so1.id = oi1.seller_order_id
        JOIN public.orders o
          ON o.id = so1.order_id
         AND o.status NOT IN ('cancelled', 'payment_failed', 'pending_payment')
        JOIN public.seller_orders so2
          ON so2.order_id = so1.order_id
         AND so2.status NOT IN ('cancelled', 'rejected')
        JOIN public.order_items oi2
          ON oi2.seller_order_id = so2.id
         AND oi2.product_id <> p_product_id
        WHERE oi1.product_id = p_product_id
          AND so1.status NOT IN ('cancelled', 'rejected')
          AND oi2.product_id IS NOT NULL
        GROUP BY oi2.product_id
    ),
    candidates AS (
        SELECT
            p.id,
            p.name,
            p.description,
            p.price,
            p.discount_price,
            public._compute_effective_product_price(p.price, p.discount_price) AS effective_price,
            p.image_url,
            p.category,
            p.brand,
            p.quantity,
            COALESCE(p.reserved_quantity, 0) AS reserved_quantity,
            GREATEST(0, COALESCE(p.available_quantity, COALESCE(p.quantity, 0) - COALESCE(p.reserved_quantity, 0))) AS available_quantity,
            COALESCE(p.low_stock_threshold, 5) AS low_stock_threshold,
            p.availability,
            COALESCE(p.average_rating, 0.00) AS average_rating,
            COALESCE(p.review_count, 0) AS review_count,
            p.shop_id,
            s.name AS shop_name,
            COALESCE(cp.co_count, 0) AS co_purchase_count,
            CASE
                WHEN v_target_orders > 0 AND COALESCE(cp.co_count, 0) > 0
                    THEN ROUND((cp.co_count::NUMERIC / v_target_orders::NUMERIC) * 100, 1)
                ELSE 0
            END AS confidence_score,
            COALESCE(cp.co_count, 0) = 0 AS is_complementary_fallback,
            (
                COALESCE(cp.co_count, 0) * 100.0
                + CASE WHEN v_target.shop_id IS NOT NULL AND p.shop_id = v_target.shop_id THEN 25.0 ELSE 0.0 END
                + CASE
                    WHEN v_target.category IS NOT NULL AND p.category IS NOT NULL
                         AND LOWER(TRIM(p.category)) <> LOWER(TRIM(v_target.category))
                         AND v_target.shop_id IS NOT NULL AND p.shop_id = v_target.shop_id
                    THEN 15.0
                    WHEN v_target.category IS NOT NULL AND p.category IS NOT NULL
                         AND LOWER(TRIM(p.category)) = LOWER(TRIM(v_target.category))
                    THEN 10.0
                    ELSE 0.0
                END
                + COALESCE(p.popularity_score, 0) * 0.2
                + (COALESCE(p.average_rating, 0) * 3.0)
            )::NUMERIC AS rank_score
        FROM public.products p
        LEFT JOIN public.shops s ON s.id = p.shop_id
        LEFT JOIN co_purchases cp ON cp.product_id = p.id
        WHERE p.id <> p_product_id
          AND COALESCE(p.is_deleted, FALSE) = FALSE
          AND COALESCE(p.moderation_status, 'approved') = 'approved'
          AND (
              p.shop_id IS NULL OR (
                  COALESCE(s.is_active, TRUE) = TRUE
                  AND COALESCE(s.verification_status, 'verified') NOT IN ('suspended', 'rejected')
              )
          )
          AND p.availability = 'In Stock'
          AND GREATEST(0, COALESCE(p.available_quantity, COALESCE(p.quantity, 0) - COALESCE(p.reserved_quantity, 0))) > 0
          AND (
              COALESCE(cp.co_count, 0) > 0
              OR (v_target.shop_id IS NOT NULL AND p.shop_id = v_target.shop_id)
              OR (v_target.category IS NOT NULL AND p.category IS NOT NULL AND LOWER(TRIM(p.category)) = LOWER(TRIM(v_target.category)))
          )
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', c.id,
                'name', c.name,
                'description', c.description,
                'price', c.price,
                'discount_price', c.discount_price,
                'effectivePrice', c.effective_price,
                'image_url', c.image_url,
                'category', c.category,
                'brand', c.brand,
                'quantity', c.quantity,
                'reserved_quantity', c.reserved_quantity,
                'available_quantity', c.available_quantity,
                'low_stock_threshold', c.low_stock_threshold,
                'availability', c.availability,
                'average_rating', c.average_rating,
                'review_count', c.review_count,
                'shop_id', c.shop_id,
                'shop', CASE WHEN c.shop_id IS NOT NULL THEN jsonb_build_object('id', c.shop_id, 'name', c.shop_name) ELSE NULL END,
                'coPurchaseCount', c.co_purchase_count,
                'confidenceScore', c.confidence_score,
                'isComplementaryFallback', c.is_complementary_fallback
            )
            ORDER BY c.rank_score DESC, c.review_count DESC, c.id
        ),
        '[]'::JSONB
    )
    INTO v_result
    FROM (
        SELECT *
        FROM candidates
        ORDER BY rank_score DESC, review_count DESC, id
        LIMIT v_limit
    ) c;

    RETURN COALESCE(v_result, '[]'::JSONB);
END;
$$;

-- ============================================================================
-- 2. UPGRADE PERSONALIZED RECOMMENDATIONS WITH SEARCH HISTORY AFFINITY
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_recommended_products(
    p_user_id UUID DEFAULT NULL,
    p_recent_product_ids UUID[] DEFAULT '{}'::UUID[],
    p_exclude_product_ids UUID[] DEFAULT '{}'::UUID[],
    p_limit INTEGER DEFAULT 12
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 12), 24));
    v_result JSONB;
BEGIN
    WITH user_signals AS (
        -- Wishlist signals (highest intent)
        SELECT
            p.category,
            p.brand,
            3.0::NUMERIC AS weight
        FROM public.wishlist_items w
        JOIN public.products p ON p.id = w.product_id
        WHERE p_user_id IS NOT NULL
          AND w.user_id = p_user_id
          AND COALESCE(p.is_deleted, FALSE) = FALSE

        UNION ALL

        -- Persisted recently viewed signals
        SELECT
            p.category,
            p.brand,
            GREATEST(1.0, 2.5 - (EXTRACT(EPOCH FROM (NOW() - rv.viewed_at)) / 86400.0) * 0.2)::NUMERIC AS weight
        FROM public.recently_viewed_products rv
        JOIN public.products p ON p.id = rv.product_id
        WHERE p_user_id IS NOT NULL
          AND rv.user_id = p_user_id
          AND COALESCE(p.is_deleted, FALSE) = FALSE

        UNION ALL

        -- Guest / client-supplied recent product IDs
        SELECT
            p.category,
            p.brand,
            2.0::NUMERIC AS weight
        FROM public.products p
        WHERE COALESCE(array_length(p_recent_product_ids, 1), 0) > 0
          AND p.id = ANY(p_recent_product_ids)
          AND COALESCE(p.is_deleted, FALSE) = FALSE

        UNION ALL

        -- Past purchase category & brand affinity
        SELECT
            p.category,
            p.brand,
            2.5::NUMERIC AS weight
        FROM public.orders o
        JOIN public.seller_orders so ON so.order_id = o.id
        JOIN public.order_items oi ON oi.seller_order_id = so.id
        JOIN public.products p ON p.id = oi.product_id
        WHERE p_user_id IS NOT NULL
          AND o.user_id = p_user_id
          AND so.status NOT IN ('cancelled', 'rejected')
          AND o.status NOT IN ('cancelled', 'payment_failed', 'pending_payment')
          AND COALESCE(p.is_deleted, FALSE) = FALSE

        UNION ALL

        -- Search history affinity (recent search terms matched to catalog categories & brands)
        SELECT
            p.category,
            p.brand,
            GREATEST(0.8, 2.2 - (EXTRACT(EPOCH FROM (NOW() - sh.last_searched_at)) / 86400.0) * 0.15)::NUMERIC AS weight
        FROM public.search_history sh
        JOIN public.products p
          ON (
              p.name ILIKE '%' || sh.normalized_query || '%'
              OR COALESCE(p.category, '') ILIKE '%' || sh.normalized_query || '%'
              OR COALESCE(p.brand, '') ILIKE '%' || sh.normalized_query || '%'
          )
        WHERE p_user_id IS NOT NULL
          AND sh.user_id = p_user_id
          AND sh.last_searched_at >= NOW() - INTERVAL '30 days'
          AND COALESCE(p.is_deleted, FALSE) = FALSE
    ),
    category_affinity AS (
        SELECT LOWER(TRIM(category)) AS cat, SUM(weight) AS cat_score
        FROM user_signals
        WHERE category IS NOT NULL AND TRIM(category) <> ''
        GROUP BY LOWER(TRIM(category))
    ),
    brand_affinity AS (
        SELECT LOWER(TRIM(brand)) AS br, SUM(weight) AS brand_score
        FROM user_signals
        WHERE brand IS NOT NULL AND TRIM(brand) <> ''
        GROUP BY LOWER(TRIM(brand))
    ),
    product_popularity AS (
        SELECT
            oi.product_id,
            COUNT(*)::INTEGER AS order_hits
        FROM public.order_items oi
        JOIN public.seller_orders so ON so.id = oi.seller_order_id
        JOIN public.orders o ON o.id = so.order_id
        WHERE so.status NOT IN ('cancelled', 'rejected')
          AND o.status NOT IN ('cancelled', 'payment_failed', 'pending_payment')
          AND o.created_at >= NOW() - INTERVAL '60 days'
          AND oi.product_id IS NOT NULL
        GROUP BY oi.product_id
    ),
    scored AS (
        SELECT
            p.id,
            p.name,
            p.description,
            p.price,
            p.discount_price,
            p.image_url,
            p.category,
            p.brand,
            p.quantity,
            p.reserved_quantity,
            GREATEST(0, COALESCE(p.available_quantity, COALESCE(p.quantity, 0) - COALESCE(p.reserved_quantity, 0))) AS available_quantity,
            p.low_stock_threshold,
            p.availability,
            COALESCE(p.average_rating, 0.00) AS average_rating,
            COALESCE(p.review_count, 0) AS review_count,
            p.shop_id,
            s.name AS shop_name,
            COALESCE(ca.cat_score, 0) AS cat_score,
            COALESCE(ba.brand_score, 0) AS brand_score,
            (
                COALESCE(ca.cat_score, 0) * 15
                + COALESCE(ba.brand_score, 0) * 10
                + (COALESCE(p.average_rating, 0) * 4)
                + LEAST(COALESCE(p.review_count, 0), 25) * 0.6
                + LEAST(COALESCE(pop.order_hits, 0), 30) * 1.2
                + COALESCE(p.popularity_score, 0) * 0.1
                + CASE WHEN COALESCE(p.discount_price, 0) > 0 AND p.discount_price < p.price THEN 4 ELSE 0 END
            )::NUMERIC AS score,
            CASE
                WHEN COALESCE(ca.cat_score, 0) > 0 OR COALESCE(ba.brand_score, 0) > 0 THEN 'based_on_activity'
                WHEN COALESCE(pop.order_hits, 0) > 0 THEN 'trending'
                ELSE 'top_rated'
            END AS recommendation_reason
        FROM public.products p
        LEFT JOIN public.shops s ON s.id = p.shop_id
        LEFT JOIN category_affinity ca
          ON p.category IS NOT NULL AND ca.cat = LOWER(TRIM(p.category))
        LEFT JOIN brand_affinity ba
          ON p.brand IS NOT NULL AND ba.br = LOWER(TRIM(p.brand))
        LEFT JOIN product_popularity pop
          ON pop.product_id = p.id
        WHERE COALESCE(p.is_deleted, FALSE) = FALSE
          AND COALESCE(p.moderation_status, 'approved') = 'approved'
          AND (
              p.shop_id IS NULL OR (
                  COALESCE(s.is_active, TRUE) = TRUE
                  AND COALESCE(s.verification_status, 'verified') NOT IN ('suspended', 'rejected')
              )
          )
          AND p.availability = 'In Stock'
          AND GREATEST(0, COALESCE(p.available_quantity, COALESCE(p.quantity, 0) - COALESCE(p.reserved_quantity, 0))) > 0
          AND NOT (p.id = ANY(COALESCE(p_exclude_product_ids, '{}'::UUID[])))
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', s.id,
                'name', s.name,
                'description', s.description,
                'price', s.price,
                'discount_price', s.discount_price,
                'image_url', s.image_url,
                'category', s.category,
                'brand', s.brand,
                'quantity', s.quantity,
                'reserved_quantity', s.reserved_quantity,
                'available_quantity', s.available_quantity,
                'low_stock_threshold', s.low_stock_threshold,
                'availability', s.availability,
                'average_rating', s.average_rating,
                'review_count', s.review_count,
                'shop_id', s.shop_id,
                'shop', CASE WHEN s.shop_id IS NOT NULL THEN jsonb_build_object('id', s.shop_id, 'name', s.shop_name) ELSE NULL END,
                'recommendationReason', s.recommendation_reason,
                'score', ROUND(s.score, 2)
            )
            ORDER BY s.score DESC, s.review_count DESC, s.id
        ),
        '[]'::JSONB
    )
    INTO v_result
    FROM (
        SELECT *
        FROM scored
        ORDER BY score DESC, review_count DESC, id
        LIMIT v_limit
    ) s;

    RETURN COALESCE(v_result, '[]'::JSONB);
END;
$$;

REVOKE ALL ON FUNCTION public.get_frequently_bought_together(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_frequently_bought_together(UUID, INTEGER) TO service_role;
