-- ============================================================================
-- DEEDA-MART: PHASE 10 - REVIEWS & RATINGS ATOMIC RPCS & TRIGGERS
-- Migration: 002_reviews_and_ratings_rpcs.sql
--
-- Features:
--   1. Real-time product & shop rating aggregate triggers
--   2. Atomic verified-purchase product review creation (`create_product_review_atomic`)
--   3. Atomic verified-purchase shop review creation (`create_shop_review_atomic`)
--   4. Atomic helpful vote toggle (`toggle_review_helpful_vote_atomic`)
--   5. Atomic review reporting with auto-flagging (`report_review_atomic`)
--   6. Atomic admin moderation & soft-delete (`moderate_review_atomic`)
-- ============================================================================

-- ============================================================================
-- 1. PRODUCT RATING AGGREGATE RECALCULATION & TRIGGER
-- ============================================================================
CREATE OR REPLACE FUNCTION public.recalculate_product_rating_summary(p_product_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_avg NUMERIC(3, 2);
    v_count INTEGER;
    v_breakdown JSONB;
BEGIN
    IF p_product_id IS NULL THEN
        RETURN;
    END IF;

    SELECT
        COALESCE(ROUND(AVG(rating)::NUMERIC, 2), 0.00),
        COUNT(*)::INTEGER,
        jsonb_build_object(
            '1', COUNT(*) FILTER (WHERE rating = 1),
            '2', COUNT(*) FILTER (WHERE rating = 2),
            '3', COUNT(*) FILTER (WHERE rating = 3),
            '4', COUNT(*) FILTER (WHERE rating = 4),
            '5', COUNT(*) FILTER (WHERE rating = 5)
        )
    INTO v_avg, v_count, v_breakdown
    FROM public.product_reviews
    WHERE product_id = p_product_id
      AND deleted_at IS NULL
      AND moderation_status IN ('published', 'flagged');

    UPDATE public.products
    SET
        average_rating = COALESCE(v_avg, 0.00),
        review_count = COALESCE(v_count, 0),
        rating_breakdown = COALESCE(v_breakdown, '{"1":0,"2":0,"3":0,"4":0,"5":0}'::JSONB)
    WHERE id = p_product_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_product_rating_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recalculate_product_rating_summary(OLD.product_id);
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.product_id IS DISTINCT FROM NEW.product_id THEN
        PERFORM public.recalculate_product_rating_summary(OLD.product_id);
    END IF;

    PERFORM public.recalculate_product_rating_summary(NEW.product_id);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_product_rating ON public.product_reviews;
CREATE TRIGGER trg_sync_product_rating
    AFTER INSERT OR UPDATE OR DELETE ON public.product_reviews
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_product_rating_fn();

-- ============================================================================
-- 2. SHOP RATING AGGREGATE RECALCULATION & TRIGGER
-- ============================================================================
CREATE OR REPLACE FUNCTION public.recalculate_shop_rating_summary(p_shop_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_avg_shop NUMERIC(3, 2);
    v_avg_delivery NUMERIC(3, 2);
    v_avg_service NUMERIC(3, 2);
    v_count INTEGER;
BEGIN
    IF p_shop_id IS NULL THEN
        RETURN;
    END IF;

    SELECT
        COALESCE(ROUND(AVG(shop_rating)::NUMERIC, 2), 0.00),
        COALESCE(ROUND(AVG(delivery_rating)::NUMERIC, 2), 0.00),
        COALESCE(ROUND(AVG(service_rating)::NUMERIC, 2), 0.00),
        COUNT(*)::INTEGER
    INTO v_avg_shop, v_avg_delivery, v_avg_service, v_count
    FROM public.shop_reviews
    WHERE shop_id = p_shop_id
      AND deleted_at IS NULL
      AND moderation_status IN ('published', 'flagged');

    UPDATE public.shops
    SET
        average_rating = COALESCE(v_avg_shop, 0.00),
        delivery_rating = COALESCE(v_avg_delivery, 0.00),
        service_rating = COALESCE(v_avg_service, 0.00),
        review_count = COALESCE(v_count, 0)
    WHERE id = p_shop_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_shop_rating_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recalculate_shop_rating_summary(OLD.shop_id);
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.shop_id IS DISTINCT FROM NEW.shop_id THEN
        PERFORM public.recalculate_shop_rating_summary(OLD.shop_id);
    END IF;

    PERFORM public.recalculate_shop_rating_summary(NEW.shop_id);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_shop_rating ON public.shop_reviews;
CREATE TRIGGER trg_sync_shop_rating
    AFTER INSERT OR UPDATE OR DELETE ON public.shop_reviews
    FOR EACH ROW EXECUTE FUNCTION public.trg_sync_shop_rating_fn();

-- ============================================================================
-- 3. ATOMIC VERIFIED-PURCHASE PRODUCT REVIEW CREATION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_product_review_atomic(
    p_user_id UUID,
    p_product_id UUID,
    p_order_item_id UUID,
    p_rating SMALLINT,
    p_title TEXT,
    p_comment TEXT,
    p_images JSONB DEFAULT '[]'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item RECORD;
    v_existing_id UUID;
    v_review_id UUID;
    v_img JSONB;
    v_idx SMALLINT := 0;
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF p_rating < 1 OR p_rating > 5 THEN
        RAISE EXCEPTION 'INVALID_RATING: Star rating must be between 1 and 5.';
    END IF;

    IF LENGTH(TRIM(COALESCE(p_comment, ''))) < 5 THEN
        RAISE EXCEPTION 'INVALID_COMMENT: Review text must be at least 5 characters.';
    END IF;

    -- Verify purchase ownership, product match, and delivered fulfillment
    SELECT
        oi.id AS order_item_id,
        oi.product_id,
        so.id AS seller_order_id,
        so.order_id,
        so.shop_id,
        so.status AS seller_order_status,
        so.delivered_at,
        o.user_id AS buyer_id
    INTO v_item
    FROM public.order_items oi
    JOIN public.seller_orders so ON so.id = oi.seller_order_id
    JOIN public.orders o ON o.id = so.order_id
    WHERE oi.id = p_order_item_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_ITEM_NOT_FOUND: Order item % does not exist.', p_order_item_id;
    END IF;

    IF v_item.buyer_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You can only review items from your own orders.';
    END IF;

    IF v_item.product_id IS DISTINCT FROM p_product_id THEN
        RAISE EXCEPTION 'PRODUCT_MISMATCH: Selected order item does not belong to this product.';
    END IF;

    IF v_item.seller_order_status NOT IN ('delivered', 'partially_returned', 'returned')
       AND v_item.delivered_at IS NULL THEN
        RAISE EXCEPTION 'NOT_VERIFIED_DELIVERY: Only delivered purchases can be reviewed.';
    END IF;

    SELECT id INTO v_existing_id
    FROM public.product_reviews
    WHERE user_id = p_user_id
      AND order_item_id = p_order_item_id
      AND deleted_at IS NULL;

    IF v_existing_id IS NOT NULL THEN
        RAISE EXCEPTION 'REVIEW_ALREADY_EXISTS: You have already reviewed this purchased item.';
    END IF;

    INSERT INTO public.product_reviews (
        product_id,
        shop_id,
        user_id,
        order_id,
        seller_order_id,
        order_item_id,
        rating,
        title,
        comment,
        is_verified_purchase,
        moderation_status
    )
    VALUES (
        p_product_id,
        v_item.shop_id,
        p_user_id,
        v_item.order_id,
        v_item.seller_order_id,
        p_order_item_id,
        p_rating,
        NULLIF(TRIM(COALESCE(p_title, '')), ''),
        TRIM(p_comment),
        TRUE,
        'published'
    )
    RETURNING id INTO v_review_id;

    IF jsonb_typeof(p_images) = 'array' THEN
        FOR v_img IN SELECT * FROM jsonb_array_elements(p_images)
        LOOP
            IF COALESCE(v_img->>'imageUrl', '') <> '' THEN
                INSERT INTO public.product_review_images (
                    review_id,
                    image_url,
                    public_id,
                    sort_order
                )
                VALUES (
                    v_review_id,
                    v_img->>'imageUrl',
                    NULLIF(v_img->>'publicId', ''),
                    v_idx
                );
                v_idx := v_idx + 1;
            END IF;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'reviewId', v_review_id,
        'productId', p_product_id,
        'shopId', v_item.shop_id
    );
END;
$$;

-- ============================================================================
-- 4. ATOMIC VERIFIED-PURCHASE SHOP REVIEW CREATION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_shop_review_atomic(
    p_user_id UUID,
    p_seller_order_id UUID,
    p_shop_rating SMALLINT,
    p_delivery_rating SMALLINT,
    p_service_rating SMALLINT,
    p_feedback TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_so RECORD;
    v_existing_id UUID;
    v_review_id UUID;
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF p_shop_rating < 1 OR p_shop_rating > 5
       OR p_delivery_rating < 1 OR p_delivery_rating > 5
       OR p_service_rating < 1 OR p_service_rating > 5 THEN
        RAISE EXCEPTION 'INVALID_RATING: Shop, delivery, and seller service ratings must be between 1 and 5.';
    END IF;

    IF LENGTH(TRIM(COALESCE(p_feedback, ''))) < 5 THEN
        RAISE EXCEPTION 'INVALID_FEEDBACK: Shop feedback must be at least 5 characters.';
    END IF;

    SELECT
        so.id AS seller_order_id,
        so.order_id,
        so.shop_id,
        so.status,
        so.delivered_at,
        o.user_id AS buyer_id
    INTO v_so
    FROM public.seller_orders so
    JOIN public.orders o ON o.id = so.order_id
    WHERE so.id = p_seller_order_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SELLER_ORDER_NOT_FOUND: Seller package % does not exist.', p_seller_order_id;
    END IF;

    IF v_so.buyer_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: You can only review shops from your own orders.';
    END IF;

    IF v_so.status NOT IN ('delivered', 'partially_returned', 'returned')
       AND v_so.delivered_at IS NULL THEN
        RAISE EXCEPTION 'NOT_VERIFIED_DELIVERY: Shop reviews can only be submitted after delivery.';
    END IF;

    SELECT id INTO v_existing_id
    FROM public.shop_reviews
    WHERE user_id = p_user_id
      AND seller_order_id = p_seller_order_id
      AND deleted_at IS NULL;

    IF v_existing_id IS NOT NULL THEN
        RAISE EXCEPTION 'REVIEW_ALREADY_EXISTS: You have already reviewed this shop for this order.';
    END IF;

    INSERT INTO public.shop_reviews (
        shop_id,
        user_id,
        order_id,
        seller_order_id,
        shop_rating,
        delivery_rating,
        service_rating,
        feedback,
        is_verified_purchase,
        moderation_status
    )
    VALUES (
        v_so.shop_id,
        p_user_id,
        v_so.order_id,
        p_seller_order_id,
        p_shop_rating,
        p_delivery_rating,
        p_service_rating,
        TRIM(p_feedback),
        TRUE,
        'published'
    )
    RETURNING id INTO v_review_id;

    RETURN jsonb_build_object(
        'reviewId', v_review_id,
        'shopId', v_so.shop_id
    );
END;
$$;

-- ============================================================================
-- 5. ATOMIC HELPFUL VOTE TOGGLE
-- ============================================================================
CREATE OR REPLACE FUNCTION public.toggle_review_helpful_vote_atomic(
    p_review_id UUID,
    p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_review RECORD;
    v_existing_vote UUID;
    v_user_voted BOOLEAN;
    v_new_count INTEGER;
BEGIN
    SET LOCAL lock_timeout = '5s';

    SELECT id, user_id, moderation_status, deleted_at
    INTO v_review
    FROM public.product_reviews
    WHERE id = p_review_id
    FOR UPDATE;

    IF NOT FOUND OR v_review.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'REVIEW_NOT_FOUND: Product review does not exist.';
    END IF;

    IF v_review.moderation_status NOT IN ('published', 'flagged') THEN
        RAISE EXCEPTION 'REVIEW_UNAVAILABLE: Cannot vote on a hidden or rejected review.';
    END IF;

    IF v_review.user_id = p_user_id THEN
        RAISE EXCEPTION 'SELF_VOTE_FORBIDDEN: You cannot mark your own review as helpful.';
    END IF;

    SELECT id INTO v_existing_vote
    FROM public.review_helpful_votes
    WHERE review_id = p_review_id
      AND user_id = p_user_id;

    IF v_existing_vote IS NOT NULL THEN
        DELETE FROM public.review_helpful_votes WHERE id = v_existing_vote;
        v_user_voted := FALSE;
    ELSE
        INSERT INTO public.review_helpful_votes (review_id, user_id)
        VALUES (p_review_id, p_user_id);
        v_user_voted := TRUE;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_new_count
    FROM public.review_helpful_votes
    WHERE review_id = p_review_id;

    UPDATE public.product_reviews
    SET helpful_count = v_new_count
    WHERE id = p_review_id;

    RETURN jsonb_build_object(
        'reviewId', p_review_id,
        'helpfulCount', v_new_count,
        'userVoted', v_user_voted
    );
END;
$$;

-- ============================================================================
-- 6. ATOMIC REVIEW REPORTING + AUTO-FLAGGING
-- ============================================================================
CREATE OR REPLACE FUNCTION public.report_review_atomic(
    p_review_type TEXT,
    p_review_id UUID,
    p_reporter_id UUID,
    p_reporter_role TEXT,
    p_reason TEXT,
    p_details TEXT DEFAULT NULL,
    p_auto_flag_threshold INTEGER DEFAULT 3
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_author_id UUID;
    v_deleted_at TIMESTAMPTZ;
    v_mod_status TEXT;
    v_report_id UUID;
    v_report_count INTEGER;
    v_auto_flagged BOOLEAN := FALSE;
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF p_review_type = 'product' THEN
        SELECT user_id, deleted_at, moderation_status
        INTO v_author_id, v_deleted_at, v_mod_status
        FROM public.product_reviews
        WHERE id = p_review_id
        FOR UPDATE;
    ELSIF p_review_type = 'shop' THEN
        SELECT user_id, deleted_at, moderation_status
        INTO v_author_id, v_deleted_at, v_mod_status
        FROM public.shop_reviews
        WHERE id = p_review_id
        FOR UPDATE;
    ELSE
        RAISE EXCEPTION 'INVALID_REVIEW_TYPE: review_type must be product or shop.';
    END IF;

    IF v_author_id IS NULL OR v_deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'REVIEW_NOT_FOUND: Review does not exist.';
    END IF;

    IF v_author_id = p_reporter_id THEN
        RAISE EXCEPTION 'SELF_REPORT_FORBIDDEN: You cannot report your own review.';
    END IF;

    IF p_review_type = 'product' THEN
        IF EXISTS (
            SELECT 1 FROM public.review_reports
            WHERE review_type = 'product'
              AND product_review_id = p_review_id
              AND reporter_id = p_reporter_id
              AND status = 'pending'
        ) THEN
            RAISE EXCEPTION 'ALREADY_REPORTED: You already have a pending report for this review.';
        END IF;

        INSERT INTO public.review_reports (
            review_type, product_review_id, reporter_id, reporter_role, reason, details
        )
        VALUES (
            'product', p_review_id, p_reporter_id, p_reporter_role, p_reason, NULLIF(TRIM(COALESCE(p_details, '')), '')
        )
        RETURNING id INTO v_report_id;

        SELECT COUNT(*)::INTEGER INTO v_report_count
        FROM public.review_reports
        WHERE review_type = 'product' AND product_review_id = p_review_id;

        IF v_report_count >= GREATEST(1, p_auto_flag_threshold) AND v_mod_status = 'published' THEN
            UPDATE public.product_reviews
            SET report_count = v_report_count, moderation_status = 'flagged'
            WHERE id = p_review_id;
            v_auto_flagged := TRUE;
        ELSE
            UPDATE public.product_reviews
            SET report_count = v_report_count
            WHERE id = p_review_id;
        END IF;
    ELSE
        IF EXISTS (
            SELECT 1 FROM public.review_reports
            WHERE review_type = 'shop'
              AND shop_review_id = p_review_id
              AND reporter_id = p_reporter_id
              AND status = 'pending'
        ) THEN
            RAISE EXCEPTION 'ALREADY_REPORTED: You already have a pending report for this review.';
        END IF;

        INSERT INTO public.review_reports (
            review_type, shop_review_id, reporter_id, reporter_role, reason, details
        )
        VALUES (
            'shop', p_review_id, p_reporter_id, p_reporter_role, p_reason, NULLIF(TRIM(COALESCE(p_details, '')), '')
        )
        RETURNING id INTO v_report_id;

        SELECT COUNT(*)::INTEGER INTO v_report_count
        FROM public.review_reports
        WHERE review_type = 'shop' AND shop_review_id = p_review_id;

        IF v_report_count >= GREATEST(1, p_auto_flag_threshold) AND v_mod_status = 'published' THEN
            UPDATE public.shop_reviews
            SET report_count = v_report_count, moderation_status = 'flagged'
            WHERE id = p_review_id;
            v_auto_flagged := TRUE;
        ELSE
            UPDATE public.shop_reviews
            SET report_count = v_report_count
            WHERE id = p_review_id;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'reportId', v_report_id,
        'reviewType', p_review_type,
        'reviewId', p_review_id,
        'reportCount', v_report_count,
        'autoFlagged', v_auto_flagged
    );
END;
$$;

-- ============================================================================
-- 7. ATOMIC ADMIN MODERATION & SOFT DELETE
-- ============================================================================
CREATE OR REPLACE FUNCTION public.moderate_review_atomic(
    p_review_type TEXT,
    p_review_id UUID,
    p_admin_id UUID,
    p_action TEXT,
    p_new_status TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prev_status TEXT;
    v_deleted_at TIMESTAMPTZ;
    v_target_status TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    IF p_review_type = 'product' THEN
        SELECT moderation_status, deleted_at
        INTO v_prev_status, v_deleted_at
        FROM public.product_reviews
        WHERE id = p_review_id
        FOR UPDATE;
    ELSIF p_review_type = 'shop' THEN
        SELECT moderation_status, deleted_at
        INTO v_prev_status, v_deleted_at
        FROM public.shop_reviews
        WHERE id = p_review_id
        FOR UPDATE;
    ELSE
        RAISE EXCEPTION 'INVALID_REVIEW_TYPE: review_type must be product or shop.';
    END IF;

    IF v_prev_status IS NULL THEN
        RAISE EXCEPTION 'REVIEW_NOT_FOUND: Review does not exist.';
    END IF;

    IF p_action = 'delete' THEN
        IF v_deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'REVIEW_ALREADY_DELETED: Review is already deleted.';
        END IF;
        v_target_status := v_prev_status;

        IF p_review_type = 'product' THEN
            UPDATE public.product_reviews
            SET deleted_at = NOW(), deleted_by = p_admin_id, moderation_reason = COALESCE(NULLIF(TRIM(p_reason), ''), moderation_reason)
            WHERE id = p_review_id;

            UPDATE public.review_reports
            SET status = 'reviewed_action_taken', reviewed_by = p_admin_id, resolved_at = NOW(),
                resolution_notes = COALESCE(NULLIF(TRIM(p_reason), ''), 'Review deleted by admin')
            WHERE review_type = 'product' AND product_review_id = p_review_id AND status = 'pending';
        ELSE
            UPDATE public.shop_reviews
            SET deleted_at = NOW(), deleted_by = p_admin_id, moderation_reason = COALESCE(NULLIF(TRIM(p_reason), ''), moderation_reason)
            WHERE id = p_review_id;

            UPDATE public.review_reports
            SET status = 'reviewed_action_taken', reviewed_by = p_admin_id, resolved_at = NOW(),
                resolution_notes = COALESCE(NULLIF(TRIM(p_reason), ''), 'Review deleted by admin')
            WHERE review_type = 'shop' AND shop_review_id = p_review_id AND status = 'pending';
        END IF;
    ELSE
        IF v_deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'REVIEW_NOT_FOUND: Deleted review cannot be moderated.';
        END IF;

        v_target_status := COALESCE(p_new_status, 'published');
        IF v_target_status NOT IN ('published', 'flagged', 'hidden', 'rejected') THEN
            RAISE EXCEPTION 'INVALID_STATUS: Invalid moderation status.';
        END IF;

        IF p_review_type = 'product' THEN
            UPDATE public.product_reviews
            SET
                moderation_status = v_target_status,
                moderation_reason = COALESCE(NULLIF(TRIM(p_reason), ''), moderation_reason),
                moderated_by = p_admin_id,
                moderated_at = NOW()
            WHERE id = p_review_id;

            UPDATE public.review_reports
            SET
                status = CASE WHEN v_target_status IN ('hidden', 'rejected') THEN 'reviewed_action_taken' ELSE 'dismissed' END,
                reviewed_by = p_admin_id,
                resolved_at = NOW(),
                resolution_notes = COALESCE(NULLIF(TRIM(p_reason), ''), 'Resolved via admin moderation')
            WHERE review_type = 'product' AND product_review_id = p_review_id AND status = 'pending';
        ELSE
            UPDATE public.shop_reviews
            SET
                moderation_status = v_target_status,
                moderation_reason = COALESCE(NULLIF(TRIM(p_reason), ''), moderation_reason),
                moderated_by = p_admin_id,
                moderated_at = NOW()
            WHERE id = p_review_id;

            UPDATE public.review_reports
            SET
                status = CASE WHEN v_target_status IN ('hidden', 'rejected') THEN 'reviewed_action_taken' ELSE 'dismissed' END,
                reviewed_by = p_admin_id,
                resolved_at = NOW(),
                resolution_notes = COALESCE(NULLIF(TRIM(p_reason), ''), 'Resolved via admin moderation')
            WHERE review_type = 'shop' AND shop_review_id = p_review_id AND status = 'pending';
        END IF;
    END IF;

    INSERT INTO public.review_moderation_logs (
        review_type, review_id, actor_id, actor_role, action, previous_status, new_status, reason
    )
    VALUES (
        p_review_type, p_review_id, p_admin_id, 'admin', p_action, v_prev_status, v_target_status, NULLIF(TRIM(COALESCE(p_reason, '')), '')
    );

    RETURN jsonb_build_object(
        'reviewType', p_review_type,
        'reviewId', p_review_id,
        'action', p_action,
        'previousStatus', v_prev_status,
        'newStatus', v_target_status
    );
END;
$$;
