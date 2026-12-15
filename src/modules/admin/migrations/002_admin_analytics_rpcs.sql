-- ============================================================================
-- DEEDA-MART: PHASE 13 - ADMIN MARKETPLACE ANALYTICS RPC
-- Migration: 002_admin_analytics_rpcs.sql
--
-- Computes all 11 Phase 13 Admin Analytics metrics + operational queue counts
-- and daily time-series in a single atomic SQL call:
--   1. Total orders
--   2. Gross merchandise value (GMV)
--   3. Net revenue (Net Merchandise Revenue & Net Platform Earnings)
--   4. Platform commission
--   5. Total customers
--   6. Active sellers
--   7. Top products
--   8. Top shops
--   9. Failed payments
--   10. Refund rates
--   11. Cancellation rates
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_admin_marketplace_analytics(
    p_date_from TIMESTAMPTZ DEFAULT NULL,
    p_date_to TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_total_orders BIGINT := 0;
    v_paid_orders BIGINT := 0;
    v_delivered_orders BIGINT := 0;
    v_cancelled_orders BIGINT := 0;
    v_cancelled_amount NUMERIC(14, 2) := 0;

    v_gmv NUMERIC(14, 2) := 0;
    v_paid_gmv NUMERIC(14, 2) := 0;

    v_refunded_count BIGINT := 0;
    v_refunded_orders_count BIGINT := 0;
    v_total_refunded NUMERIC(14, 2) := 0;

    v_platform_commission NUMERIC(14, 2) := 0;
    v_commission_reversed NUMERIC(14, 2) := 0;
    v_platform_subsidies NUMERIC(14, 2) := 0;
    v_platform_adjustments NUMERIC(14, 2) := 0;
    v_net_platform_revenue NUMERIC(14, 2) := 0;
    v_net_merchandise_revenue NUMERIC(14, 2) := 0;

    v_total_customers BIGINT := 0;
    v_new_customers BIGINT := 0;
    v_total_users BIGINT := 0;
    v_total_products BIGINT := 0;
    v_total_shops BIGINT := 0;
    v_total_wholesalers BIGINT := 0;
    v_active_sellers BIGINT := 0;

    v_failed_payments_count BIGINT := 0;
    v_failed_payments_amount NUMERIC(14, 2) := 0;
    v_total_payments_count BIGINT := 0;
    v_failed_attempts_count BIGINT := 0;

    v_refund_rate NUMERIC(6, 2) := 0;
    v_cancellation_rate NUMERIC(6, 2) := 0;
    v_payment_failure_rate NUMERIC(6, 2) := 0;

    v_top_products JSONB := '[]'::JSONB;
    v_top_shops JSONB := '[]'::JSONB;
    v_daily_series JSONB := '[]'::JSONB;
    v_queues JSONB := '{}'::JSONB;

    v_series_start DATE;
    v_series_end DATE;
BEGIN
    -- 1. Order & GMV metrics
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE o.payment_status IN ('paid', 'partially_refunded', 'refunded')),
        COUNT(*) FILTER (WHERE o.status IN ('delivered', 'partially_delivered')),
        COUNT(*) FILTER (WHERE o.status IN ('cancelled', 'partially_cancelled')),
        COALESCE(SUM(o.grand_total) FILTER (WHERE o.status IN ('cancelled', 'partially_cancelled')), 0),
        COALESCE(SUM(o.grand_total) FILTER (WHERE o.status NOT IN ('payment_failed', 'cancelled')), 0),
        COALESCE(SUM(o.grand_total) FILTER (WHERE o.payment_status IN ('paid', 'partially_refunded', 'refunded')), 0)
    INTO
        v_total_orders,
        v_paid_orders,
        v_delivered_orders,
        v_cancelled_orders,
        v_cancelled_amount,
        v_gmv,
        v_paid_gmv
    FROM public.orders o
    WHERE (p_date_from IS NULL OR o.created_at >= p_date_from)
      AND (p_date_to IS NULL OR o.created_at <= p_date_to);

    -- 2. Refund metrics
    SELECT
        COUNT(*),
        COUNT(DISTINCT r.order_id),
        COALESCE(SUM(r.approved_amount), 0)
    INTO
        v_refunded_count,
        v_refunded_orders_count,
        v_total_refunded
    FROM public.refunds r
    WHERE r.status = 'succeeded'
      AND (p_date_from IS NULL OR r.created_at >= p_date_from)
      AND (p_date_to IS NULL OR r.created_at <= p_date_to);

    -- 3. Platform Commission & Net Revenue (from immutable platform_ledger_entries if populated, else seller_orders)
    SELECT
        COALESCE(SUM(CASE WHEN ple.entry_type = 'commission_earned' THEN ABS(ple.amount) ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN ple.entry_type = 'commission_reversed' THEN ABS(ple.amount) ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN ple.entry_type = 'subsidy_expense' THEN ABS(ple.amount)
                          WHEN ple.entry_type = 'subsidy_reversed' THEN -ABS(ple.amount)
                          ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN ple.entry_type IN ('manual_adjustment', 'refund_adjustment') THEN ple.earnings_impact ELSE 0 END), 0)
    INTO
        v_platform_commission,
        v_commission_reversed,
        v_platform_subsidies,
        v_platform_adjustments
    FROM public.platform_ledger_entries ple
    WHERE (p_date_from IS NULL OR ple.created_at >= p_date_from)
      AND (p_date_to IS NULL OR ple.created_at <= p_date_to);

    IF v_platform_commission = 0 THEN
        SELECT COALESCE(SUM(so.commission_amount), 0)
        INTO v_platform_commission
        FROM public.seller_orders so
        WHERE so.status NOT IN ('cancelled', 'rejected')
          AND (p_date_from IS NULL OR so.created_at >= p_date_from)
          AND (p_date_to IS NULL OR so.created_at <= p_date_to);
    END IF;

    v_platform_commission := GREATEST(0, ROUND(v_platform_commission - v_commission_reversed, 2));
    v_net_platform_revenue := ROUND(v_platform_commission - v_platform_subsidies + v_platform_adjustments, 2);
    v_net_merchandise_revenue := GREATEST(0, ROUND(v_paid_gmv - v_total_refunded, 2));

    -- 4. Customer & Seller Ecosystem Counts
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE role = 'user'),
        COUNT(*) FILTER (
            WHERE role = 'user'
              AND (p_date_from IS NULL OR created_at >= p_date_from)
              AND (p_date_to IS NULL OR created_at <= p_date_to)
        )
    INTO v_total_users, v_total_customers, v_new_customers
    FROM public.users;

    SELECT COUNT(*) INTO v_total_products FROM public.products WHERE COALESCE(is_deleted, FALSE) = FALSE;
    SELECT COUNT(*) INTO v_total_shops FROM public.shops;
    SELECT COUNT(*) INTO v_total_wholesalers FROM public.wholesalers;

    SELECT COUNT(DISTINCT s.owner_id)
    INTO v_active_sellers
    FROM public.shops s
    JOIN public.users u ON u.id = s.owner_id
    WHERE COALESCE(s.is_active, TRUE) = TRUE
      AND COALESCE(s.verification_status, 'verified') = 'verified'
      AND COALESCE(u.status, 'active') = 'active';

    -- 5. Failed Payments Metrics
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE p.status = 'failed'),
        COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'failed'), 0)
    INTO
        v_total_payments_count,
        v_failed_payments_count,
        v_failed_payments_amount
    FROM public.payments p
    WHERE (p_date_from IS NULL OR p.created_at >= p_date_from)
      AND (p_date_to IS NULL OR p.created_at <= p_date_to);

    SELECT COUNT(*)
    INTO v_failed_attempts_count
    FROM public.payment_attempts pa
    WHERE pa.status = 'failed'
      AND (p_date_from IS NULL OR pa.created_at >= p_date_from)
      AND (p_date_to IS NULL OR pa.created_at <= p_date_to);

    -- 6. Rates (%)
    IF v_paid_orders > 0 THEN
        v_refund_rate := LEAST(100, ROUND((v_refunded_orders_count::NUMERIC / v_paid_orders::NUMERIC) * 100, 2));
    END IF;

    IF v_total_orders > 0 THEN
        v_cancellation_rate := LEAST(100, ROUND((v_cancelled_orders::NUMERIC / v_total_orders::NUMERIC) * 100, 2));
    END IF;

    IF v_total_payments_count > 0 THEN
        v_payment_failure_rate := LEAST(100, ROUND((v_failed_payments_count::NUMERIC / v_total_payments_count::NUMERIC) * 100, 2));
    END IF;

    -- 7. Top Products (by revenue & units sold)
    SELECT COALESCE(jsonb_agg(row_to_json(tp)), '[]'::JSONB)
    INTO v_top_products
    FROM (
        SELECT
            oi.product_id AS "productId",
            COALESCE(p.name, MAX(oi.product_name)) AS "productName",
            COALESCE(p.image_url, MAX(oi.product_image_url)) AS "imageUrl",
            p.category AS "category",
            p.brand AS "brand",
            s.id AS "shopId",
            s.name AS "shopName",
            SUM(oi.quantity)::BIGINT AS "unitsSold",
            COUNT(DISTINCT so.order_id)::BIGINT AS "ordersCount",
            ROUND(SUM(oi.line_total), 2) AS "revenue"
        FROM public.order_items oi
        JOIN public.seller_orders so ON so.id = oi.seller_order_id
        JOIN public.orders o ON o.id = so.order_id
        LEFT JOIN public.products p ON p.id = oi.product_id
        LEFT JOIN public.shops s ON s.id = so.shop_id
        WHERE so.status NOT IN ('cancelled', 'rejected')
          AND o.status NOT IN ('payment_failed', 'cancelled')
          AND (p_date_from IS NULL OR o.created_at >= p_date_from)
          AND (p_date_to IS NULL OR o.created_at <= p_date_to)
        GROUP BY oi.product_id, p.name, p.image_url, p.category, p.brand, s.id, s.name
        ORDER BY "revenue" DESC, "unitsSold" DESC
        LIMIT 10
    ) tp;

    -- 8. Top Shops (by GMV & orders)
    SELECT COALESCE(jsonb_agg(row_to_json(ts)), '[]'::JSONB)
    INTO v_top_shops
    FROM (
        SELECT
            so.shop_id AS "shopId",
            COALESCE(s.name, MAX(so.shop_name_snapshot)) AS "shopName",
            s.category AS "category",
            s.location AS "location",
            COALESCE(s.verification_status, 'verified') AS "verificationStatus",
            COALESCE(s.average_rating, 0) AS "averageRating",
            COUNT(*)::BIGINT AS "ordersCount",
            ROUND(SUM(so.total_amount), 2) AS "gmv",
            ROUND(SUM(so.commission_amount), 2) AS "commissionEarned",
            ROUND(SUM(so.net_seller_amount), 2) AS "netSellerEarnings"
        FROM public.seller_orders so
        JOIN public.orders o ON o.id = so.order_id
        LEFT JOIN public.shops s ON s.id = so.shop_id
        WHERE so.status NOT IN ('cancelled', 'rejected')
          AND o.status NOT IN ('payment_failed', 'cancelled')
          AND (p_date_from IS NULL OR o.created_at >= p_date_from)
          AND (p_date_to IS NULL OR o.created_at <= p_date_to)
        GROUP BY so.shop_id, s.name, s.category, s.location, s.verification_status, s.average_rating
        ORDER BY "gmv" DESC, "ordersCount" DESC
        LIMIT 10
    ) ts;

    -- 9. Daily Time Series (for trend chart)
    v_series_end := COALESCE(p_date_to::DATE, CURRENT_DATE);
    v_series_start := COALESCE(p_date_from::DATE, v_series_end - 29);
    IF v_series_end - v_series_start > 90 THEN
        v_series_start := v_series_end - 90;
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(ds) ORDER BY ds."date" ASC), '[]'::JSONB)
    INTO v_daily_series
    FROM (
        SELECT
            days.day_date::TEXT AS "date",
            COALESCE(ord.orders_count, 0)::BIGINT AS "orders",
            COALESCE(ord.gmv_amount, 0)::NUMERIC(14,2) AS "gmv",
            COALESCE(ord.cancellations_count, 0)::BIGINT AS "cancellations",
            COALESCE(ref.refunds_amount, 0)::NUMERIC(14,2) AS "refunds"
        FROM (
            SELECT gs::DATE AS day_date
            FROM generate_series(v_series_start::TIMESTAMP, v_series_end::TIMESTAMP, INTERVAL '1 day') AS gs
        ) days
        LEFT JOIN (
            SELECT
                o.created_at::DATE AS day_date,
                COUNT(o.id) AS orders_count,
                COALESCE(SUM(o.grand_total) FILTER (WHERE o.status NOT IN ('payment_failed', 'cancelled')), 0) AS gmv_amount,
                COUNT(o.id) FILTER (WHERE o.status IN ('cancelled', 'partially_cancelled')) AS cancellations_count
            FROM public.orders o
            WHERE o.created_at::DATE BETWEEN v_series_start AND v_series_end
            GROUP BY o.created_at::DATE
        ) ord ON ord.day_date = days.day_date
        LEFT JOIN (
            SELECT
                r.created_at::DATE AS day_date,
                COALESCE(SUM(r.approved_amount), 0) AS refunds_amount
            FROM public.refunds r
            WHERE r.status = 'succeeded'
              AND r.created_at::DATE BETWEEN v_series_start AND v_series_end
            GROUP BY r.created_at::DATE
        ) ref ON ref.day_date = days.day_date
    ) ds;

    -- 10. Operational Action Queues (live backlog counts regardless of date filter)
    v_queues := jsonb_build_object(
        'pendingShopVerifications', (SELECT COUNT(*) FROM public.shops WHERE verification_status IN ('pending', 'under_review')),
        'pendingProductModerations', (SELECT COUNT(*) FROM public.products WHERE COALESCE(is_deleted, FALSE) = FALSE AND moderation_status IN ('pending', 'flagged')),
        'pendingSettlements', (SELECT COUNT(*) FROM public.settlement_requests WHERE status IN ('requested', 'under_review', 'approved', 'processing')),
        'openDisputes', (SELECT COUNT(*) FROM public.disputes WHERE status IN ('open', 'under_review', 'awaiting_seller', 'awaiting_customer')),
        'refundExceptions', (SELECT COUNT(*) FROM public.refunds WHERE status IN ('exception', 'failed', 'pending')),
        'failedWebhooks', (SELECT COUNT(*) FROM public.payment_webhook_events WHERE processing_status = 'failed'),
        'deadLetterEmails', (SELECT COUNT(*) FROM public.email_logs WHERE status = 'dead_letter'),
        'deadLetterOutbox', (SELECT COUNT(*) FROM public.notification_outbox WHERE status IN ('failed', 'dead_letter'))
    );

    RETURN jsonb_build_object(
        'summary', jsonb_build_object(
            'totalOrders', v_total_orders,
            'paidOrders', v_paid_orders,
            'deliveredOrders', v_delivered_orders,
            'cancelledOrders', v_cancelled_orders,
            'grossMerchandiseValue', v_gmv,
            'paidGmv', v_paid_gmv,
            'netRevenue', v_net_merchandise_revenue,
            'netPlatformRevenue', v_net_platform_revenue,
            'platformCommission', v_platform_commission,
            'totalCustomers', v_total_customers,
            'newCustomers', v_new_customers,
            'activeSellers', v_active_sellers,
            'totalUsers', v_total_users,
            'totalProducts', v_total_products,
            'totalShops', v_total_shops,
            'totalWholesalers', v_total_wholesalers,
            'failedPayments', jsonb_build_object(
                'count', v_failed_payments_count,
                'attemptsCount', v_failed_attempts_count,
                'totalAmount', v_failed_payments_amount,
                'failureRatePercent', v_payment_failure_rate
            ),
            'refundMetrics', jsonb_build_object(
                'refundedCount', v_refunded_count,
                'refundedOrdersCount', v_refunded_orders_count,
                'totalRefundedAmount', v_total_refunded,
                'refundRatePercent', v_refund_rate
            ),
            'cancellationMetrics', jsonb_build_object(
                'cancelledOrdersCount', v_cancelled_orders,
                'cancelledAmount', v_cancelled_amount,
                'cancellationRatePercent', v_cancellation_rate
            )
        ),
        'topProducts', v_top_products,
        'topShops', v_top_shops,
        'dailySeries', v_daily_series,
        'operationalQueues', v_queues
    );
END;
$$;
