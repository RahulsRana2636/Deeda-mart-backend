-- ============================================================================
-- DEEDA-MART: PHASE 11 - CUSTOMER ENGAGEMENT RPCS & ALERT TRIGGERS
-- Migration: 002_customer_engagement_rpcs_and_triggers.sql
--
-- Features:
--   1. Effective selling price helper (`_compute_effective_product_price`)
--   2. Atomic recently-viewed upsert & history cap (`record_product_view_atomic`)
--   3. Product update trigger enqueuing Back-in-Stock & Price Drop events into `notification_outbox`
--   4. Multi-signal Related Products RPC (`get_related_products`)
--   5. Personalized Recommendations RPC (`get_recommended_products`)
-- ============================================================================

-- ============================================================================
-- 1. EFFECTIVE SELLING PRICE HELPER
-- ============================================================================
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
-- 2. ATOMIC RECENTLY VIEWED RECORDING (UPSERT + CAP AT p_max_items)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_product_view_atomic(
    p_user_id UUID,
    p_product_id UUID,
    p_max_items INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_cap INTEGER := GREATEST(1, LEAST(COALESCE(p_max_items, 30), 100));
    v_row RECORD;
BEGIN
    IF p_user_id IS NULL OR p_product_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_INPUT: user_id and product_id are required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.products p
        WHERE p.id = p_product_id
          AND COALESCE(p.is_deleted, FALSE) = FALSE
    ) THEN
        RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % does not exist.', p_product_id;
    END IF;

    INSERT INTO public.recently_viewed_products (user_id, product_id, view_count, viewed_at)
    VALUES (p_user_id, p_product_id, 1, NOW())
    ON CONFLICT (user_id, product_id)
    DO UPDATE SET
        view_count = public.recently_viewed_products.view_count + 1,
        viewed_at = NOW()
    RETURNING * INTO v_row;

    DELETE FROM public.recently_viewed_products
    WHERE id IN (
        SELECT id
        FROM public.recently_viewed_products
        WHERE user_id = p_user_id
        ORDER BY viewed_at DESC
        OFFSET v_cap
    );

    RETURN jsonb_build_object(
        'id', v_row.id,
        'userId', v_row.user_id,
        'productId', v_row.product_id,
        'viewCount', v_row.view_count,
        'viewedAt', v_row.viewed_at
    );
END;
$$;

-- ============================================================================
-- 3. PRODUCT TRIGGER FOR BACK-IN-STOCK & PRICE DROP NOTIFICATIONS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.trg_products_engagement_events_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_old_avail INTEGER;
    v_new_avail INTEGER;
    v_old_effective NUMERIC;
    v_new_effective NUMERIC;
    v_drop_amount NUMERIC;
    v_drop_percent INTEGER;
    v_shop_active BOOLEAN := TRUE;
    v_bucket BIGINT;
BEGIN
    IF COALESCE(NEW.is_deleted, FALSE) = TRUE THEN
        RETURN NEW;
    END IF;

    IF NEW.shop_id IS NOT NULL THEN
        SELECT COALESCE(s.is_active, TRUE)
        INTO v_shop_active
        FROM public.shops s
        WHERE s.id = NEW.shop_id;
    END IF;

    IF v_shop_active = FALSE THEN
        RETURN NEW;
    END IF;

    v_old_avail := GREATEST(0, COALESCE(OLD.quantity, 0) - COALESCE(OLD.reserved_quantity, 0));
    v_new_avail := GREATEST(0, COALESCE(NEW.quantity, 0) - COALESCE(NEW.reserved_quantity, 0));

    -- 3a. Back-in-Stock Transition (Out of Stock -> In Stock with available units > 0)
    IF (OLD.availability = 'Out of Stock' OR v_old_avail <= 0)
       AND NEW.availability = 'In Stock'
       AND v_new_avail > 0 THEN
        v_bucket := FLOOR(EXTRACT(EPOCH FROM NOW()) / 60)::BIGINT;
        INSERT INTO public.notification_outbox (
            event_name,
            payload,
            status,
            idempotency_key
        ) VALUES (
            'product.back_in_stock',
            jsonb_build_object(
                'productId', NEW.id,
                'productName', NEW.name,
                'availableQuantity', v_new_avail,
                'price', public._compute_effective_product_price(NEW.price, NEW.discount_price),
                'retailPrice', NEW.price,
                'discountPrice', NEW.discount_price,
                'imageUrl', NEW.image_url,
                'shopId', NEW.shop_id
            ),
            'pending',
            'back_in_stock:' || NEW.id::TEXT || ':' || v_bucket::TEXT
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    -- 3b. Price Drop Detection (Effective selling price decreased by at least 1.00)
    v_old_effective := public._compute_effective_product_price(OLD.price, OLD.discount_price);
    v_new_effective := public._compute_effective_product_price(NEW.price, NEW.discount_price);
    v_drop_amount := v_old_effective - v_new_effective;

    IF v_old_effective > 0 AND v_new_effective > 0 AND v_drop_amount >= 1 THEN
        v_drop_percent := GREATEST(1, ROUND((v_drop_amount / v_old_effective) * 100)::INTEGER);
        INSERT INTO public.notification_outbox (
            event_name,
            payload,
            status,
            idempotency_key
        ) VALUES (
            'product.price_drop',
            jsonb_build_object(
                'productId', NEW.id,
                'productName', NEW.name,
                'oldPrice', v_old_effective,
                'newPrice', v_new_effective,
                'dropAmount', ROUND(v_drop_amount, 2),
                'discountPercent', v_drop_percent,
                'imageUrl', NEW.image_url,
                'shopId', NEW.shop_id
            ),
            'pending',
            'price_drop:' || NEW.id::TEXT || ':' || v_new_effective::TEXT || ':' || TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD')
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_engagement_events ON public.products;
CREATE TRIGGER trg_products_engagement_events
    AFTER UPDATE OF quantity, reserved_quantity, availability, price, discount_price, is_deleted, shop_id
    ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.trg_products_engagement_events_fn();

-- ============================================================================
-- 4. MULTI-SIGNAL RELATED PRODUCTS RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_related_products(
    p_product_id UUID,
    p_limit INTEGER DEFAULT 8
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 8), 24));
    v_target RECORD;
    v_target_price NUMERIC;
    v_result JSONB;
BEGIN
    SELECT
        p.id,
        p.category,
        p.brand,
        p.price,
        p.discount_price
    INTO v_target
    FROM public.products p
    WHERE p.id = p_product_id
      AND COALESCE(p.is_deleted, FALSE) = FALSE;

    IF NOT FOUND THEN
        RETURN '[]'::JSONB;
    END IF;

    v_target_price := public._compute_effective_product_price(v_target.price, v_target.discount_price);

    WITH co_purchased AS (
        SELECT
            oi2.product_id,
            COUNT(DISTINCT oi2.order_id)::INTEGER AS co_orders
        FROM public.order_items oi1
        JOIN public.order_items oi2
          ON oi1.order_id = oi2.order_id
         AND oi2.product_id <> p_product_id
        JOIN public.orders o
          ON o.id = oi1.order_id
         AND o.status NOT IN ('cancelled', 'pending_payment')
        WHERE oi1.product_id = p_product_id
          AND oi2.product_id IS NOT NULL
        GROUP BY oi2.product_id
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
            COALESCE(cp.co_orders, 0) AS co_orders,
            (
                CASE
                    WHEN v_target.category IS NOT NULL AND p.category IS NOT NULL
                         AND LOWER(TRIM(p.category)) = LOWER(TRIM(v_target.category))
                    THEN 50 ELSE 0
                END
                + CASE
                    WHEN v_target.brand IS NOT NULL AND p.brand IS NOT NULL
                         AND LOWER(TRIM(p.brand)) = LOWER(TRIM(v_target.brand))
                    THEN 25 ELSE 0
                END
                + CASE
                    WHEN v_target_price > 0
                         AND ABS(public._compute_effective_product_price(p.price, p.discount_price) - v_target_price) <= (v_target_price * 0.35)
                    THEN 20 ELSE 0
                END
                + LEAST(COALESCE(cp.co_orders, 0) * 15, 45)
                + (COALESCE(p.average_rating, 0) * 3)
                + (LEAST(COALESCE(p.review_count, 0), 20) * 0.5)
            )::NUMERIC AS score,
            CASE
                WHEN COALESCE(cp.co_orders, 0) > 0 THEN 'frequently_bought_together'
                WHEN v_target.category IS NOT NULL AND p.category IS NOT NULL
                     AND LOWER(TRIM(p.category)) = LOWER(TRIM(v_target.category)) THEN 'same_category'
                WHEN v_target.brand IS NOT NULL AND p.brand IS NOT NULL
                     AND LOWER(TRIM(p.brand)) = LOWER(TRIM(v_target.brand)) THEN 'same_brand'
                WHEN v_target_price > 0
                     AND ABS(public._compute_effective_product_price(p.price, p.discount_price) - v_target_price) <= (v_target_price * 0.35) THEN 'similar_price'
                ELSE 'top_rated'
            END AS relation_reason
        FROM public.products p
        LEFT JOIN public.shops s ON s.id = p.shop_id
        LEFT JOIN co_purchased cp ON cp.product_id = p.id
        WHERE p.id <> p_product_id
          AND COALESCE(p.is_deleted, FALSE) = FALSE
          AND COALESCE(s.is_active, TRUE) = TRUE
          AND p.availability = 'In Stock'
          AND GREATEST(0, COALESCE(p.available_quantity, COALESCE(p.quantity, 0) - COALESCE(p.reserved_quantity, 0))) > 0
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
                'relationReason', s.relation_reason,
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

-- ============================================================================
-- 5. PERSONALIZED PRODUCT RECOMMENDATIONS RPC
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
        JOIN public.order_items oi ON oi.order_id = o.id
        JOIN public.products p ON p.id = oi.product_id
        WHERE p_user_id IS NOT NULL
          AND o.user_id = p_user_id
          AND o.status NOT IN ('cancelled', 'pending_payment')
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
        JOIN public.orders o ON o.id = oi.order_id
        WHERE o.status NOT IN ('cancelled', 'pending_payment')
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
          AND COALESCE(s.is_active, TRUE) = TRUE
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

-- ============================================================================
-- 6. SERVICE_ROLE ONLY RPC EXECUTION PERMISSIONS
-- ============================================================================
REVOKE ALL ON FUNCTION public._compute_effective_product_price(NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_product_view_atomic(UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_related_products(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_recommended_products(UUID, UUID[], UUID[], INTEGER) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public._compute_effective_product_price(NUMERIC, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_product_view_atomic(UUID, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_related_products(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_recommended_products(UUID, UUID[], UUID[], INTEGER) TO service_role;
