-- ============================================================================
-- DEEDA-MART: PHASE 2 - CUSTOMER ORDER MANAGEMENT ENHANCEMENTS
-- Migration: 011_customer_order_enhancements.sql
--
-- Adds:
--   1. Delivery milestone & ETA columns on public.seller_orders:
--      - expected_delivery_at (defaults to created_at + 5 days)
--      - shipped_at (automatically stamped on transition to 'shipped')
--      - delivered_at (automatically stamped on transition to 'delivered')
--   2. Backfill for existing seller_orders rows
--   3. Lightweight BEFORE INSERT OR UPDATE trigger preserving all Phase 3 RPCs
--   4. Customer search & filtering performance indexes
-- ============================================================================

-- 1. ADD DELIVERY MILESTONE COLUMNS TO public.seller_orders
ALTER TABLE public.seller_orders
    ADD COLUMN IF NOT EXISTS expected_delivery_at TIMESTAMPTZ;

ALTER TABLE public.seller_orders
    ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ;

ALTER TABLE public.seller_orders
    ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

-- 2. BACKFILL EXISTING ROWS SAFELY
UPDATE public.seller_orders
SET expected_delivery_at = created_at + INTERVAL '5 days'
WHERE expected_delivery_at IS NULL;

-- 3. TRIGGER FUNCTION TO MAINTAIN DELIVERY MILESTONES AUTOMATICALLY
CREATE OR REPLACE FUNCTION public.set_seller_order_delivery_milestones()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.expected_delivery_at IS NULL THEN
            NEW.expected_delivery_at := COALESCE(NEW.created_at, NOW()) + INTERVAL '5 days';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.expected_delivery_at IS NULL THEN
            NEW.expected_delivery_at := COALESCE(OLD.expected_delivery_at, OLD.created_at, NOW()) + INTERVAL '5 days';
        END IF;

        IF NEW.status = 'shipped' AND OLD.status IS DISTINCT FROM 'shipped' AND NEW.shipped_at IS NULL THEN
            NEW.shipped_at := NOW();
        END IF;

        IF NEW.status = 'delivered' AND OLD.status IS DISTINCT FROM 'delivered' AND NEW.delivered_at IS NULL THEN
            NEW.delivered_at := NOW();
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seller_orders_delivery_milestones ON public.seller_orders;
CREATE TRIGGER trg_seller_orders_delivery_milestones
    BEFORE INSERT OR UPDATE ON public.seller_orders
    FOR EACH ROW EXECUTE FUNCTION public.set_seller_order_delivery_milestones();

-- 4. CUSTOMER ORDER FILTER & SEARCH PERFORMANCE INDEXES
CREATE INDEX IF NOT EXISTS idx_orders_user_created_status
    ON public.orders(user_id, created_at DESC, status, payment_status);

CREATE INDEX IF NOT EXISTS idx_seller_orders_order_shop_name
    ON public.seller_orders(order_id, shop_name_snapshot);
