-- ============================================================================
-- DEEDA-MART: FIX RELATED PRODUCTS RPC ORDER_ITEMS JOIN
-- Migration: 004_fix_related_products_order_join.sql
--
-- Fixes `column oi1.order_id does not exist` in `public.get_related_products`
-- by joining `public.order_items` through `public.seller_orders` (`seller_order_id`).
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
            COUNT(DISTINCT so2.order_id)::INTEGER AS co_orders
        FROM public.order_items oi1
        JOIN public.seller_orders so1
          ON so1.id = oi1.seller_order_id
         AND so1.status NOT IN ('cancelled', 'rejected')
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

REVOKE ALL ON FUNCTION public.get_related_products(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_related_products(UUID, INTEGER) TO service_role;
