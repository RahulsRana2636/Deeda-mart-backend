-- ============================================================================
-- DEEDA-MART: PHASE 14 - SEARCH & DISCOVERY RPCS
-- Migration: 002_search_and_discovery_rpcs.sql
--
-- Features:
--   1. Popularity score refresh RPC (`refresh_product_popularity_scores`)
--   2. Advanced faceted FTS + trigram search RPC (`search_products_advanced`)
--   3. Grouped autocomplete suggestions RPC (`get_search_suggestions`)
--   4. Atomic search query logging & history cap (`record_search_query_atomic`)
--   5. Atomic guest search history merge (`merge_guest_search_history_atomic`)
--   6. Search click-through tracking (`record_search_click_atomic`)
--   7. Trending searches (`get_trending_searches`) & Admin analytics (`get_search_analytics_summary`)
-- ============================================================================

-- ============================================================================
-- 1. REFRESH PRODUCT POPULARITY SCORES
-- ============================================================================
CREATE OR REPLACE FUNCTION public.refresh_product_popularity_scores()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_updated INTEGER := 0;
BEGIN
    WITH order_stats AS (
        SELECT
            oi.product_id,
            COALESCE(SUM(oi.quantity), 0)::NUMERIC AS units_sold_30d,
            COUNT(DISTINCT so.order_id)::NUMERIC AS orders_30d
        FROM public.order_items oi
        JOIN public.seller_orders so ON so.id = oi.seller_order_id
        JOIN public.orders o ON o.id = so.order_id
        WHERE so.status NOT IN ('cancelled', 'rejected')
          AND o.status NOT IN ('cancelled', 'payment_failed', 'pending_payment')
          AND o.created_at >= NOW() - INTERVAL '30 days'
          AND oi.product_id IS NOT NULL
        GROUP BY oi.product_id
    ),
    wishlist_stats AS (
        SELECT
            w.product_id,
            COUNT(*)::NUMERIC AS wishlist_count
        FROM public.wishlist_items w
        GROUP BY w.product_id
    ),
    view_stats AS (
        SELECT
            rv.product_id,
            COALESCE(SUM(rv.view_count), 0)::NUMERIC AS view_hits
        FROM public.recently_viewed_products rv
        WHERE rv.viewed_at >= NOW() - INTERVAL '30 days'
        GROUP BY rv.product_id
    ),
    computed AS (
        SELECT
            p.id,
            ROUND((
                COALESCE(os.units_sold_30d, 0) * 5.0
                + COALESCE(os.orders_30d, 0) * 8.0
                + COALESCE(ws.wishlist_count, 0) * 2.5
                + LEAST(COALESCE(vs.view_hits, 0), 200) * 0.5
                + (COALESCE(p.average_rating, 0) * 6.0)
                + (LEAST(COALESCE(p.review_count, 0), 50) * 0.8)
            )::NUMERIC, 2) AS new_score
        FROM public.products p
        LEFT JOIN order_stats os ON os.product_id = p.id
        LEFT JOIN wishlist_stats ws ON ws.product_id = p.id
        LEFT JOIN view_stats vs ON vs.product_id = p.id
        WHERE COALESCE(p.is_deleted, FALSE) = FALSE
    )
    UPDATE public.products p
    SET popularity_score = c.new_score
    FROM computed c
    WHERE p.id = c.id
      AND p.popularity_score IS DISTINCT FROM c.new_score;

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

-- Run initial backfill of popularity scores
SELECT public.refresh_product_popularity_scores();

-- ============================================================================
-- 2. ADVANCED PRODUCT SEARCH & FACETS RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.search_products_advanced(
    p_query TEXT DEFAULT NULL,
    p_category_ids UUID[] DEFAULT NULL,
    p_categories TEXT[] DEFAULT NULL,
    p_brand_ids UUID[] DEFAULT NULL,
    p_brands TEXT[] DEFAULT NULL,
    p_shop_ids UUID[] DEFAULT NULL,
    p_min_price NUMERIC DEFAULT NULL,
    p_max_price NUMERIC DEFAULT NULL,
    p_min_rating NUMERIC DEFAULT NULL,
    p_availability TEXT DEFAULT 'in_stock',
    p_sort_by TEXT DEFAULT 'relevance',
    p_page INTEGER DEFAULT 1,
    p_limit INTEGER DEFAULT 24
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_raw_query TEXT := TRIM(COALESCE(p_query, ''));
    v_has_query BOOLEAN := LENGTH(v_raw_query) > 0;
    v_tsquery TSQUERY := NULL;
    v_prefix_tsquery TSQUERY := NULL;
    v_prefix_expr TEXT := NULL;
    v_page INTEGER := GREATEST(1, COALESCE(p_page, 1));
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 24), 48));
    v_offset INTEGER := (v_page - 1) * v_limit;
    v_availability TEXT := COALESCE(NULLIF(LOWER(TRIM(p_availability)), ''), 'in_stock');
    v_sort_by TEXT := COALESCE(NULLIF(LOWER(TRIM(p_sort_by)), ''), CASE WHEN LENGTH(TRIM(COALESCE(p_query, ''))) > 0 THEN 'relevance' ELSE 'popularity' END);
    v_total BIGINT := 0;
    v_items JSONB := '[]'::JSONB;
    v_cat_facets JSONB := '[]'::JSONB;
    v_brand_facets JSONB := '[]'::JSONB;
    v_shop_facets JSONB := '[]'::JSONB;
    v_price_range JSONB := '{"min":0,"max":0}'::JSONB;
    v_rating_buckets JSONB := '[]'::JSONB;
    v_avail_counts JSONB := '{"inStock":0,"lowStock":0,"onSale":0,"outOfStock":0,"total":0}'::JSONB;
BEGIN
    IF v_has_query THEN
        BEGIN
            v_tsquery := websearch_to_tsquery('english', v_raw_query);
        EXCEPTION WHEN OTHERS THEN
            v_tsquery := plainto_tsquery('english', v_raw_query);
        END;

        SELECT STRING_AGG(lexeme || ':*', ' & ')
        INTO v_prefix_expr
        FROM (
            SELECT REGEXP_REPLACE(tok, '[^a-zA-Z0-9]+', '', 'g') AS lexeme
            FROM unnest(string_to_array(LOWER(v_raw_query), ' ')) AS tok
        ) t
        WHERE lexeme <> '';

        IF v_prefix_expr IS NOT NULL AND v_prefix_expr <> '' THEN
            BEGIN
                v_prefix_tsquery := to_tsquery('simple', v_prefix_expr);
            EXCEPTION WHEN OTHERS THEN
                v_prefix_tsquery := NULL;
            END;
        END IF;
    END IF;

    -- Build base catalog & query-matched set in a temp table for multi-facet aggregation + pagination
    CREATE TEMP TABLE tmp_search_base ON COMMIT DROP AS
    SELECT
        p.id,
        p.name,
        p.sku,
        p.description,
        p.price,
        p.discount_price,
        public._compute_effective_product_price(p.price, p.discount_price) AS effective_price,
        CASE
            WHEN COALESCE(p.discount_price, 0) > 0 AND p.discount_price < p.price AND p.price > 0
                THEN ROUND(((p.price - p.discount_price) / p.price) * 100, 2)
            ELSE 0
        END AS discount_percent,
        p.image_url,
        p.category,
        p.category_id,
        c.name AS category_name,
        c.slug AS category_slug,
        p.brand,
        p.brand_id,
        b.name AS brand_name,
        b.slug AS brand_slug,
        COALESCE(b.is_verified, FALSE) AS brand_verified,
        p.quantity,
        COALESCE(p.reserved_quantity, 0) AS reserved_quantity,
        GREATEST(0, COALESCE(p.available_quantity, COALESCE(p.quantity, 0) - COALESCE(p.reserved_quantity, 0))) AS available_quantity,
        COALESCE(p.low_stock_threshold, 5) AS low_stock_threshold,
        CASE
            WHEN p.availability = 'Out of Stock'
                 OR GREATEST(0, COALESCE(p.available_quantity, COALESCE(p.quantity, 0) - COALESCE(p.reserved_quantity, 0))) <= 0
                THEN 'Out of Stock'
            ELSE 'In Stock'
        END AS effective_availability,
        COALESCE(p.average_rating, 0.00) AS average_rating,
        COALESCE(p.review_count, 0) AS review_count,
        p.rating_breakdown,
        COALESCE(p.popularity_score, 0) AS popularity_score,
        p.shop_id,
        s.name AS shop_name,
        s.location AS shop_location,
        COALESCE(s.average_rating, 0.00) AS shop_average_rating,
        COALESCE(s.review_count, 0) AS shop_review_count,
        p.created_at,
        p.updated_at,
        CASE
            WHEN NOT v_has_query THEN 1.0::NUMERIC
            ELSE (
                COALESCE(ts_rank_cd(p.search_vector, v_tsquery), 0) * 10.0
                + CASE WHEN v_prefix_tsquery IS NOT NULL AND p.search_vector @@ v_prefix_tsquery THEN 4.0 ELSE 0.0 END
                + CASE WHEN LOWER(p.name) LIKE LOWER(v_raw_query) || '%' THEN 6.0 ELSE 0.0 END
                + CASE WHEN LOWER(p.name) LIKE '%' || LOWER(v_raw_query) || '%' THEN 3.0 ELSE 0.0 END
                + COALESCE(similarity(p.name, v_raw_query), 0) * 5.0
                + COALESCE(similarity(COALESCE(p.brand, ''), v_raw_query), 0) * 2.5
                + COALESCE(similarity(COALESCE(s.name, ''), v_raw_query), 0) * 2.0
            )::NUMERIC
        END AS relevance_score
    FROM public.products p
    LEFT JOIN public.shops s ON s.id = p.shop_id
    LEFT JOIN public.categories c ON c.id = p.category_id
    LEFT JOIN public.brands b ON b.id = p.brand_id
    WHERE COALESCE(p.is_deleted, FALSE) = FALSE
      AND COALESCE(p.moderation_status, 'approved') = 'approved'
      AND (
          p.shop_id IS NULL OR (
              COALESCE(s.is_active, TRUE) = TRUE
              AND COALESCE(s.verification_status, 'verified') NOT IN ('suspended', 'rejected')
          )
      )
      AND (
          NOT v_has_query
          OR (v_tsquery IS NOT NULL AND p.search_vector @@ v_tsquery)
          OR (v_prefix_tsquery IS NOT NULL AND p.search_vector @@ v_prefix_tsquery)
          OR p.name ILIKE '%' || v_raw_query || '%'
          OR COALESCE(p.brand, '') ILIKE '%' || v_raw_query || '%'
          OR COALESCE(p.category, '') ILIKE '%' || v_raw_query || '%'
          OR COALESCE(p.sku, '') ILIKE '%' || v_raw_query || '%'
          OR COALESCE(s.name, '') ILIKE '%' || v_raw_query || '%'
          OR similarity(p.name, v_raw_query) >= 0.22
          OR similarity(COALESCE(p.brand, ''), v_raw_query) >= 0.30
      );

    -- Apply all user-selected filters for result set
    CREATE TEMP TABLE tmp_search_filtered ON COMMIT DROP AS
    SELECT *
    FROM tmp_search_base b
    WHERE (
        (COALESCE(array_length(p_category_ids, 1), 0) = 0 AND COALESCE(array_length(p_categories, 1), 0) = 0)
        OR (COALESCE(array_length(p_category_ids, 1), 0) > 0 AND b.category_id = ANY(p_category_ids))
        OR (
            COALESCE(array_length(p_categories, 1), 0) > 0
            AND EXISTS (
                SELECT 1 FROM unnest(p_categories) AS cat
                WHERE LOWER(TRIM(COALESCE(b.category_name, b.category, ''))) = LOWER(TRIM(cat))
                   OR LOWER(TRIM(COALESCE(b.category_slug, ''))) = LOWER(TRIM(cat))
            )
        )
    )
    AND (
        (COALESCE(array_length(p_brand_ids, 1), 0) = 0 AND COALESCE(array_length(p_brands, 1), 0) = 0)
        OR (COALESCE(array_length(p_brand_ids, 1), 0) > 0 AND b.brand_id = ANY(p_brand_ids))
        OR (
            COALESCE(array_length(p_brands, 1), 0) > 0
            AND EXISTS (
                SELECT 1 FROM unnest(p_brands) AS br
                WHERE LOWER(TRIM(COALESCE(b.brand_name, b.brand, ''))) = LOWER(TRIM(br))
                   OR LOWER(TRIM(COALESCE(b.brand_slug, ''))) = LOWER(TRIM(br))
            )
        )
    )
    AND (
        COALESCE(array_length(p_shop_ids, 1), 0) = 0
        OR b.shop_id = ANY(p_shop_ids)
    )
    AND (p_min_price IS NULL OR b.effective_price >= p_min_price)
    AND (p_max_price IS NULL OR b.effective_price <= p_max_price)
    AND (p_min_rating IS NULL OR b.average_rating >= p_min_rating)
    AND (
        CASE v_availability
            WHEN 'all' THEN TRUE
            WHEN 'out_of_stock' THEN b.effective_availability = 'Out of Stock'
            WHEN 'low_stock' THEN b.effective_availability = 'In Stock' AND b.available_quantity <= b.low_stock_threshold
            WHEN 'on_sale' THEN b.effective_availability = 'In Stock' AND b.discount_percent > 0
            ELSE b.effective_availability = 'In Stock'
        END
    );

    SELECT COUNT(*) INTO v_total FROM tmp_search_filtered;

    -- Paginated sorted items
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', row_data.id,
                'name', row_data.name,
                'sku', row_data.sku,
                'description', row_data.description,
                'price', row_data.price,
                'discount_price', row_data.discount_price,
                'effectivePrice', row_data.effective_price,
                'discountPercent', row_data.discount_percent,
                'image_url', row_data.image_url,
                'category', COALESCE(row_data.category_name, row_data.category),
                'category_id', row_data.category_id,
                'brand', COALESCE(row_data.brand_name, row_data.brand),
                'brand_id', row_data.brand_id,
                'quantity', row_data.quantity,
                'reserved_quantity', row_data.reserved_quantity,
                'available_quantity', row_data.available_quantity,
                'low_stock_threshold', row_data.low_stock_threshold,
                'availability', row_data.effective_availability,
                'average_rating', row_data.average_rating,
                'review_count', row_data.review_count,
                'rating', row_data.average_rating,
                'numReviews', row_data.review_count,
                'popularity_score', row_data.popularity_score,
                'relevance_score', ROUND(row_data.relevance_score, 4),
                'shop_id', row_data.shop_id,
                'shop', CASE
                    WHEN row_data.shop_id IS NOT NULL THEN jsonb_build_object(
                        'id', row_data.shop_id,
                        'name', row_data.shop_name,
                        'location', row_data.shop_location,
                        'average_rating', row_data.shop_average_rating,
                        'review_count', row_data.shop_review_count
                    )
                    ELSE NULL
                END,
                'created_at', row_data.created_at
            )
            ORDER BY row_data.sort_rank
        ),
        '[]'::JSONB
    )
    INTO v_items
    FROM (
        SELECT
            f.*,
            ROW_NUMBER() OVER (
                ORDER BY
                    CASE WHEN v_sort_by = 'relevance' THEN f.relevance_score END DESC NULLS LAST,
                    CASE WHEN v_sort_by = 'popularity' THEN f.popularity_score END DESC NULLS LAST,
                    CASE WHEN v_sort_by = 'price_asc' THEN f.effective_price END ASC NULLS LAST,
                    CASE WHEN v_sort_by = 'price_desc' THEN f.effective_price END DESC NULLS LAST,
                    CASE WHEN v_sort_by = 'rating_desc' THEN f.average_rating END DESC NULLS LAST,
                    CASE WHEN v_sort_by = 'rating_desc' THEN f.review_count END DESC NULLS LAST,
                    CASE WHEN v_sort_by = 'discount_desc' THEN f.discount_percent END DESC NULLS LAST,
                    CASE WHEN v_sort_by = 'newest' THEN f.created_at END DESC NULLS LAST,
                    f.popularity_score DESC,
                    f.average_rating DESC,
                    f.created_at DESC,
                    f.id ASC
            ) AS sort_rank
        FROM tmp_search_filtered f
        LIMIT v_limit OFFSET v_offset
    ) row_data;

    -- Facets computed over tmp_search_base (so sidebar shows available facet options for the query)
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', cf.category_id,
                'name', cf.cat_name,
                'slug', cf.cat_slug,
                'count', cf.cnt
            )
            ORDER BY cf.cnt DESC, cf.cat_name ASC
        ),
        '[]'::JSONB
    )
    INTO v_cat_facets
    FROM (
        SELECT
            category_id,
            COALESCE(category_name, category) AS cat_name,
            COALESCE(category_slug, LOWER(REGEXP_REPLACE(TRIM(COALESCE(category, '')), '[^a-zA-Z0-9]+', '-', 'g'))) AS cat_slug,
            COUNT(*)::INTEGER AS cnt
        FROM tmp_search_base
        WHERE COALESCE(category_name, category, '') <> ''
          AND (v_availability = 'all' OR v_availability = 'out_of_stock' OR effective_availability = 'In Stock')
        GROUP BY category_id, COALESCE(category_name, category), COALESCE(category_slug, LOWER(REGEXP_REPLACE(TRIM(COALESCE(category, '')), '[^a-zA-Z0-9]+', '-', 'g')))
    ) cf;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', bf.brand_id,
                'name', bf.br_name,
                'slug', bf.br_slug,
                'isVerified', bf.is_verified,
                'count', bf.cnt
            )
            ORDER BY bf.cnt DESC, bf.br_name ASC
        ),
        '[]'::JSONB
    )
    INTO v_brand_facets
    FROM (
        SELECT
            brand_id,
            COALESCE(brand_name, brand) AS br_name,
            COALESCE(brand_slug, LOWER(REGEXP_REPLACE(TRIM(COALESCE(brand, '')), '[^a-zA-Z0-9]+', '-', 'g'))) AS br_slug,
            BOOL_OR(brand_verified) AS is_verified,
            COUNT(*)::INTEGER AS cnt
        FROM tmp_search_base
        WHERE COALESCE(brand_name, brand, '') <> ''
          AND (v_availability = 'all' OR v_availability = 'out_of_stock' OR effective_availability = 'In Stock')
        GROUP BY brand_id, COALESCE(brand_name, brand), COALESCE(brand_slug, LOWER(REGEXP_REPLACE(TRIM(COALESCE(brand, '')), '[^a-zA-Z0-9]+', '-', 'g')))
    ) bf;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', sf.shop_id,
                'name', sf.shop_name,
                'averageRating', sf.shop_rating,
                'count', sf.cnt
            )
            ORDER BY sf.cnt DESC, sf.shop_name ASC
        ),
        '[]'::JSONB
    )
    INTO v_shop_facets
    FROM (
        SELECT
            shop_id,
            shop_name,
            MAX(shop_average_rating) AS shop_rating,
            COUNT(*)::INTEGER AS cnt
        FROM tmp_search_base
        WHERE shop_id IS NOT NULL AND COALESCE(shop_name, '') <> ''
          AND (v_availability = 'all' OR v_availability = 'out_of_stock' OR effective_availability = 'In Stock')
        GROUP BY shop_id, shop_name
    ) sf;

    SELECT jsonb_build_object(
        'min', COALESCE(MIN(effective_price), 0),
        'max', COALESCE(MAX(effective_price), 0)
    )
    INTO v_price_range
    FROM tmp_search_base
    WHERE v_availability = 'all' OR v_availability = 'out_of_stock' OR effective_availability = 'In Stock';

    SELECT jsonb_build_array(
        jsonb_build_object('minRating', 4, 'count', COUNT(*) FILTER (WHERE average_rating >= 4)::INTEGER),
        jsonb_build_object('minRating', 3, 'count', COUNT(*) FILTER (WHERE average_rating >= 3)::INTEGER),
        jsonb_build_object('minRating', 2, 'count', COUNT(*) FILTER (WHERE average_rating >= 2)::INTEGER),
        jsonb_build_object('minRating', 1, 'count', COUNT(*) FILTER (WHERE average_rating >= 1)::INTEGER)
    )
    INTO v_rating_buckets
    FROM tmp_search_base
    WHERE v_availability = 'all' OR v_availability = 'out_of_stock' OR effective_availability = 'In Stock';

    SELECT jsonb_build_object(
        'inStock', COUNT(*) FILTER (WHERE effective_availability = 'In Stock')::INTEGER,
        'lowStock', COUNT(*) FILTER (WHERE effective_availability = 'In Stock' AND available_quantity <= low_stock_threshold)::INTEGER,
        'onSale', COUNT(*) FILTER (WHERE effective_availability = 'In Stock' AND discount_percent > 0)::INTEGER,
        'outOfStock', COUNT(*) FILTER (WHERE effective_availability = 'Out of Stock')::INTEGER,
        'total', COUNT(*)::INTEGER
    )
    INTO v_avail_counts
    FROM tmp_search_base;

    RETURN jsonb_build_object(
        'items', v_items,
        'pagination', jsonb_build_object(
            'total', v_total,
            'page', v_page,
            'limit', v_limit,
            'totalPages', GREATEST(1, CEIL(v_total::NUMERIC / v_limit)::INTEGER)
        ),
        'facets', jsonb_build_object(
            'categories', v_cat_facets,
            'brands', v_brand_facets,
            'shops', v_shop_facets,
            'priceRange', v_price_range,
            'ratingBuckets', v_rating_buckets,
            'availabilityCounts', v_avail_counts
        )
    );
END;
$$;

-- ============================================================================
-- 3. GROUPED AUTOCOMPLETE SUGGESTIONS RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_search_suggestions(
    p_query TEXT DEFAULT '',
    p_user_id UUID DEFAULT NULL,
    p_limit INTEGER DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_q TEXT := TRIM(COALESCE(p_query, ''));
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 20));
    v_products JSONB := '[]'::JSONB;
    v_categories JSONB := '[]'::JSONB;
    v_brands JSONB := '[]'::JSONB;
    v_shops JSONB := '[]'::JSONB;
    v_recent JSONB := '[]'::JSONB;
    v_trending JSONB := '[]'::JSONB;
BEGIN
    IF p_user_id IS NOT NULL THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', sh.id,
                    'query', sh.query,
                    'lastSearchedAt', sh.last_searched_at
                )
                ORDER BY sh.last_searched_at DESC
            ),
            '[]'::JSONB
        )
        INTO v_recent
        FROM (
            SELECT id, query, last_searched_at
            FROM public.search_history
            WHERE user_id = p_user_id
              AND (v_q = '' OR query ILIKE v_q || '%' OR query ILIKE '%' || v_q || '%')
            ORDER BY last_searched_at DESC
            LIMIT 5
        ) sh;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object('query', t.query, 'searchCount', t.cnt)
            ORDER BY t.cnt DESC
        ),
        '[]'::JSONB
    )
    INTO v_trending
    FROM (
        SELECT
            MIN(query) AS query,
            COUNT(*)::INTEGER AS cnt
        FROM public.search_analytics_events
        WHERE created_at >= NOW() - INTERVAL '30 days'
          AND normalized_query <> ''
          AND zero_results = FALSE
          AND (v_q = '' OR normalized_query LIKE LOWER(v_q) || '%' OR normalized_query LIKE '%' || LOWER(v_q) || '%')
        GROUP BY normalized_query
        ORDER BY COUNT(*) DESC
        LIMIT 5
    ) t;

    IF v_q <> '' THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', pr.id,
                    'name', pr.name,
                    'category', pr.category,
                    'brand', pr.brand,
                    'image_url', pr.image_url,
                    'price', pr.price,
                    'discount_price', pr.discount_price,
                    'effectivePrice', pr.effective_price,
                    'average_rating', pr.average_rating
                )
                ORDER BY pr.rank_score DESC, pr.popularity_score DESC
            ),
            '[]'::JSONB
        )
        INTO v_products
        FROM (
            SELECT
                p.id,
                p.name,
                p.category,
                p.brand,
                p.image_url,
                p.price,
                p.discount_price,
                public._compute_effective_product_price(p.price, p.discount_price) AS effective_price,
                COALESCE(p.average_rating, 0.00) AS average_rating,
                COALESCE(p.popularity_score, 0) AS popularity_score,
                (
                    CASE WHEN LOWER(p.name) LIKE LOWER(v_q) || '%' THEN 5.0 ELSE 0.0 END
                    + CASE WHEN LOWER(p.name) LIKE '%' || LOWER(v_q) || '%' THEN 2.0 ELSE 0.0 END
                    + COALESCE(similarity(p.name, v_q), 0) * 4.0
                ) AS rank_score
            FROM public.products p
            LEFT JOIN public.shops s ON s.id = p.shop_id
            WHERE COALESCE(p.is_deleted, FALSE) = FALSE
              AND COALESCE(p.moderation_status, 'approved') = 'approved'
              AND (p.shop_id IS NULL OR (COALESCE(s.is_active, TRUE) = TRUE AND COALESCE(s.verification_status, 'verified') NOT IN ('suspended', 'rejected')))
              AND (
                  p.name ILIKE '%' || v_q || '%'
                  OR COALESCE(p.brand, '') ILIKE '%' || v_q || '%'
                  OR COALESCE(p.category, '') ILIKE '%' || v_q || '%'
                  OR similarity(p.name, v_q) >= 0.25
              )
            ORDER BY rank_score DESC, p.popularity_score DESC
            LIMIT LEAST(v_limit, 6)
        ) pr;

        SELECT COALESCE(
            jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug) ORDER BY c.name),
            '[]'::JSONB
        )
        INTO v_categories
        FROM (
            SELECT id, name, slug
            FROM public.categories
            WHERE is_active = TRUE
              AND (name ILIKE '%' || v_q || '%' OR slug ILIKE '%' || v_q || '%')
            ORDER BY sort_order ASC, name ASC
            LIMIT 4
        ) c;

        SELECT COALESCE(
            jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'slug', b.slug, 'isVerified', b.is_verified) ORDER BY b.name),
            '[]'::JSONB
        )
        INTO v_brands
        FROM (
            SELECT id, name, slug, is_verified
            FROM public.brands
            WHERE is_active = TRUE
              AND (name ILIKE '%' || v_q || '%' OR slug ILIKE '%' || v_q || '%')
            ORDER BY is_verified DESC, name ASC
            LIMIT 4
        ) b;

        SELECT COALESCE(
            jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'category', s.category, 'averageRating', s.average_rating) ORDER BY s.average_rating DESC),
            '[]'::JSONB
        )
        INTO v_shops
        FROM (
            SELECT id, name, category, COALESCE(average_rating, 0.00) AS average_rating
            FROM public.shops
            WHERE COALESCE(is_active, TRUE) = TRUE
              AND COALESCE(verification_status, 'verified') NOT IN ('suspended', 'rejected')
              AND name ILIKE '%' || v_q || '%'
            ORDER BY average_rating DESC, name ASC
            LIMIT 4
        ) s;
    END IF;

    RETURN jsonb_build_object(
        'query', v_q,
        'products', v_products,
        'categories', v_categories,
        'brands', v_brands,
        'shops', v_shops,
        'recent', v_recent,
        'trending', v_trending
    );
END;
$$;

-- ============================================================================
-- 4. ATOMIC SEARCH QUERY LOGGING & HISTORY MANAGEMENT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_search_query_atomic(
    p_user_id UUID DEFAULT NULL,
    p_session_id TEXT DEFAULT NULL,
    p_query TEXT DEFAULT '',
    p_filters JSONB DEFAULT '{}'::JSONB,
    p_sort_by TEXT DEFAULT 'relevance',
    p_results_count INTEGER DEFAULT 0,
    p_max_history INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_clean_query TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_query, '')), '\s+', ' ', 'g');
    v_normalized TEXT := LOWER(v_clean_query);
    v_cap INTEGER := GREATEST(1, LEAST(COALESCE(p_max_history, 50), 100));
    v_event_id UUID;
BEGIN
    INSERT INTO public.search_analytics_events (
        user_id,
        session_id,
        query,
        normalized_query,
        filters_used,
        sort_by,
        results_count,
        zero_results
    )
    VALUES (
        p_user_id,
        p_session_id,
        v_clean_query,
        v_normalized,
        COALESCE(p_filters, '{}'::JSONB),
        COALESCE(NULLIF(p_sort_by, ''), 'relevance'),
        GREATEST(0, COALESCE(p_results_count, 0)),
        COALESCE(p_results_count, 0) = 0
    )
    RETURNING id INTO v_event_id;

    IF p_user_id IS NOT NULL AND v_normalized <> '' THEN
        INSERT INTO public.search_history (
            user_id,
            query,
            normalized_query,
            filters_snapshot,
            results_count,
            search_count,
            last_searched_at
        )
        VALUES (
            p_user_id,
            v_clean_query,
            v_normalized,
            COALESCE(p_filters, '{}'::JSONB),
            GREATEST(0, COALESCE(p_results_count, 0)),
            1,
            NOW()
        )
        ON CONFLICT (user_id, normalized_query)
        DO UPDATE SET
            query = EXCLUDED.query,
            filters_snapshot = EXCLUDED.filters_snapshot,
            results_count = EXCLUDED.results_count,
            search_count = public.search_history.search_count + 1,
            last_searched_at = NOW();

        DELETE FROM public.search_history
        WHERE id IN (
            SELECT id
            FROM public.search_history
            WHERE user_id = p_user_id
            ORDER BY last_searched_at DESC
            OFFSET v_cap
        );
    END IF;

    RETURN jsonb_build_object(
        'eventId', v_event_id,
        'recorded', TRUE
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_guest_search_history_atomic(
    p_user_id UUID,
    p_items JSONB DEFAULT '[]'::JSONB,
    p_max_history INTEGER DEFAULT 50
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item JSONB;
    v_clean_query TEXT;
    v_normalized TEXT;
    v_searched_at TIMESTAMPTZ;
    v_cap INTEGER := GREATEST(1, LEAST(COALESCE(p_max_history, 50), 100));
    v_merged INTEGER := 0;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_INPUT: user_id is required.';
    END IF;

    IF jsonb_typeof(p_items) = 'array' THEN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
        LOOP
            v_clean_query := REGEXP_REPLACE(TRIM(COALESCE(v_item->>'query', '')), '\s+', ' ', 'g');
            v_normalized := LOWER(v_clean_query);
            IF v_normalized <> '' THEN
                BEGIN
                    v_searched_at := COALESCE((v_item->>'searchedAt')::TIMESTAMPTZ, NOW());
                EXCEPTION WHEN OTHERS THEN
                    v_searched_at := NOW();
                END;

                INSERT INTO public.search_history (
                    user_id,
                    query,
                    normalized_query,
                    last_searched_at
                )
                VALUES (
                    p_user_id,
                    v_clean_query,
                    v_normalized,
                    v_searched_at
                )
                ON CONFLICT (user_id, normalized_query)
                DO UPDATE SET
                    last_searched_at = GREATEST(public.search_history.last_searched_at, EXCLUDED.last_searched_at);

                v_merged := v_merged + 1;
            END IF;
        END LOOP;
    END IF;

    DELETE FROM public.search_history
    WHERE id IN (
        SELECT id
        FROM public.search_history
        WHERE user_id = p_user_id
        ORDER BY last_searched_at DESC
        OFFSET v_cap
    );

    RETURN v_merged;
END;
$$;

-- ============================================================================
-- 5. SEARCH ANALYTICS CLICK & ADMIN SUMMARY RPCS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_search_click_atomic(
    p_event_id UUID DEFAULT NULL,
    p_user_id UUID DEFAULT NULL,
    p_query TEXT DEFAULT '',
    p_product_id UUID DEFAULT NULL,
    p_position INTEGER DEFAULT 1
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_normalized TEXT := LOWER(REGEXP_REPLACE(TRIM(COALESCE(p_query, '')), '\s+', ' ', 'g'));
BEGIN
    IF p_product_id IS NULL THEN
        RETURN FALSE;
    END IF;

    IF p_event_id IS NOT NULL THEN
        UPDATE public.search_analytics_events
        SET
            clicked_product_id = p_product_id,
            click_position = GREATEST(1, COALESCE(p_position, 1))
        WHERE id = p_event_id;

        IF FOUND THEN
            RETURN TRUE;
        END IF;
    END IF;

    INSERT INTO public.search_analytics_events (
        user_id,
        query,
        normalized_query,
        results_count,
        zero_results,
        clicked_product_id,
        click_position
    )
    VALUES (
        p_user_id,
        TRIM(COALESCE(p_query, '')),
        v_normalized,
        1,
        FALSE,
        p_product_id,
        GREATEST(1, COALESCE(p_position, 1))
    );

    RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_search_analytics_summary(
    p_days INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_days INTEGER := GREATEST(1, LEAST(COALESCE(p_days, 30), 365));
    v_since TIMESTAMPTZ := NOW() - (v_days || ' days')::INTERVAL;
    v_total_searches BIGINT := 0;
    v_unique_queries BIGINT := 0;
    v_zero_result_searches BIGINT := 0;
    v_clicked_searches BIGINT := 0;
    v_top_queries JSONB := '[]'::JSONB;
    v_zero_queries JSONB := '[]'::JSONB;
    v_daily_volume JSONB := '[]'::JSONB;
BEGIN
    SELECT
        COUNT(*),
        COUNT(DISTINCT normalized_query) FILTER (WHERE normalized_query <> ''),
        COUNT(*) FILTER (WHERE zero_results = TRUE AND normalized_query <> ''),
        COUNT(*) FILTER (WHERE clicked_product_id IS NOT NULL)
    INTO
        v_total_searches,
        v_unique_queries,
        v_zero_result_searches,
        v_clicked_searches
    FROM public.search_analytics_events
    WHERE created_at >= v_since;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'query', tq.display_query,
                'searchCount', tq.search_count,
                'avgResults', tq.avg_results,
                'clickCount', tq.click_count
            )
            ORDER BY tq.search_count DESC
        ),
        '[]'::JSONB
    )
    INTO v_top_queries
    FROM (
        SELECT
            MIN(query) AS display_query,
            COUNT(*)::INTEGER AS search_count,
            ROUND(AVG(results_count)::NUMERIC, 1) AS avg_results,
            COUNT(*) FILTER (WHERE clicked_product_id IS NOT NULL)::INTEGER AS click_count
        FROM public.search_analytics_events
        WHERE created_at >= v_since
          AND normalized_query <> ''
        GROUP BY normalized_query
        ORDER BY COUNT(*) DESC
        LIMIT 12
    ) tq;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'query', zq.display_query,
                'missCount', zq.miss_count,
                'lastSearchedAt', zq.last_seen
            )
            ORDER BY zq.miss_count DESC
        ),
        '[]'::JSONB
    )
    INTO v_zero_queries
    FROM (
        SELECT
            MIN(query) AS display_query,
            COUNT(*)::INTEGER AS miss_count,
            MAX(created_at) AS last_seen
        FROM public.search_analytics_events
        WHERE created_at >= v_since
          AND zero_results = TRUE
          AND normalized_query <> ''
        GROUP BY normalized_query
        ORDER BY COUNT(*) DESC
        LIMIT 12
    ) zq;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'date', dv.day_str,
                'searches', dv.total_cnt,
                'zeroResults', dv.zero_cnt,
                'clicks', dv.click_cnt
            )
            ORDER BY dv.day_str ASC
        ),
        '[]'::JSONB
    )
    INTO v_daily_volume
    FROM (
        SELECT
            TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS day_str,
            COUNT(*)::INTEGER AS total_cnt,
            COUNT(*) FILTER (WHERE zero_results = TRUE)::INTEGER AS zero_cnt,
            COUNT(*) FILTER (WHERE clicked_product_id IS NOT NULL)::INTEGER AS click_cnt
        FROM public.search_analytics_events
        WHERE created_at >= v_since
        GROUP BY DATE_TRUNC('day', created_at)
        ORDER BY DATE_TRUNC('day', created_at) ASC
    ) dv;

    RETURN jsonb_build_object(
        'periodDays', v_days,
        'totalSearches', v_total_searches,
        'uniqueQueries', v_unique_queries,
        'zeroResultSearches', v_zero_result_searches,
        'zeroResultRate', CASE WHEN v_total_searches > 0 THEN ROUND((v_zero_result_searches::NUMERIC / v_total_searches) * 100, 2) ELSE 0 END,
        'clickThroughCount', v_clicked_searches,
        'clickThroughRate', CASE WHEN v_total_searches > 0 THEN ROUND((v_clicked_searches::NUMERIC / v_total_searches) * 100, 2) ELSE 0 END,
        'topQueries', v_top_queries,
        'zeroResultQueries', v_zero_queries,
        'dailyVolume', v_daily_volume
    );
END;
$$;

-- ============================================================================
-- 6. SERVICE_ROLE ONLY RPC EXECUTION PERMISSIONS
-- ============================================================================
REVOKE ALL ON FUNCTION public.refresh_product_popularity_scores() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_products_advanced(TEXT, UUID[], TEXT[], UUID[], TEXT[], UUID[], NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_search_suggestions(TEXT, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_search_query_atomic(UUID, TEXT, TEXT, JSONB, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_guest_search_history_atomic(UUID, JSONB, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_search_click_atomic(UUID, UUID, TEXT, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_search_analytics_summary(INTEGER) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.refresh_product_popularity_scores() TO service_role;
GRANT EXECUTE ON FUNCTION public.search_products_advanced(TEXT, UUID[], TEXT[], UUID[], TEXT[], UUID[], NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_search_suggestions(TEXT, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_search_query_atomic(UUID, TEXT, TEXT, JSONB, TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_guest_search_history_atomic(UUID, JSONB, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_search_click_atomic(UUID, UUID, TEXT, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_search_analytics_summary(INTEGER) TO service_role;
