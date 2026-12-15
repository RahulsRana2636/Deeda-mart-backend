-- ============================================================================
-- DEEDA-MART: PHASE 6 - INVENTORY MANAGEMENT SCHEMA, CONSTRAINTS & LEDGER
-- Migration: 001_inventory_schema_and_ledger.sql
--
-- Features:
--   1. Extends public.products with reserved_quantity, generated available_quantity,
--      low_stock_threshold, sku, track_inventory, and DB-level oversell guards.
--   2. Trigger trg_products_sync_availability to keep availability synced with
--      available_quantity, is_deleted, and shop active state.
--   3. Adds refunded_quantity & restocked_quantity to public.order_items for
--      atomic partial/full refund & return restocking.
--   4. Creates public.inventory_reservations for TTL-bounded checkout holds.
--   5. Creates immutable append-only public.inventory_movements ledger.
--   6. Backfills existing products and any open pending_payment orders safely.
--   7. Zero-Trust RLS (service_role only).
-- ============================================================================

-- 1. EXTEND public.products WITH AUTHORITATIVE STOCK TRACKING
UPDATE public.products
SET quantity = 0
WHERE quantity IS NULL OR quantity < 0;

ALTER TABLE public.products
    ALTER COLUMN quantity SET DEFAULT 0,
    ALTER COLUMN quantity SET NOT NULL;

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS sku VARCHAR(100),
    ADD COLUMN IF NOT EXISTS reserved_quantity INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS low_stock_threshold INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN IF NOT EXISTS track_inventory BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS last_low_stock_alert_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'products'
          AND column_name = 'available_quantity'
    ) THEN
        ALTER TABLE public.products
            ADD COLUMN available_quantity INTEGER
            GENERATED ALWAYS AS (GREATEST(0, COALESCE(quantity, 0) - reserved_quantity)) STORED;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_quantity_non_negative') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_quantity_non_negative CHECK (quantity >= 0);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_reserved_non_negative') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_reserved_non_negative CHECK (reserved_quantity >= 0);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_reserved_lte_quantity') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_reserved_lte_quantity CHECK (reserved_quantity <= quantity);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_low_stock_threshold') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_low_stock_threshold CHECK (low_stock_threshold >= 0);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_products_shop_sku
    ON public.products(shop_id, sku)
    WHERE sku IS NOT NULL AND is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_products_available_quantity
    ON public.products(available_quantity)
    WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_products_low_stock
    ON public.products(owner_id, shop_id, available_quantity)
    WHERE is_deleted = FALSE AND track_inventory = TRUE;


-- 2. TRIGGER TO KEEP products.availability AUTHORITATIVELY SYNCED
CREATE OR REPLACE FUNCTION public.sync_product_availability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_available INTEGER;
    v_shop_active BOOLEAN := TRUE;
BEGIN
    v_available := GREATEST(0, COALESCE(NEW.quantity, 0) - COALESCE(NEW.reserved_quantity, 0));

    IF NEW.shop_id IS NOT NULL THEN
        SELECT COALESCE(s.is_active, TRUE)
        INTO v_shop_active
        FROM public.shops s
        WHERE s.id = NEW.shop_id;
    END IF;

    IF COALESCE(NEW.is_deleted, FALSE) = TRUE OR v_shop_active = FALSE THEN
        NEW.availability := 'Out of Stock';
    ELSIF COALESCE(NEW.track_inventory, TRUE) = TRUE AND v_available <= 0 THEN
        NEW.availability := 'Out of Stock';
    ELSIF COALESCE(NEW.track_inventory, TRUE) = TRUE AND v_available > 0 THEN
        NEW.availability := 'In Stock';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_sync_availability ON public.products;
CREATE TRIGGER trg_products_sync_availability
    BEFORE INSERT OR UPDATE OF quantity, reserved_quantity, is_deleted, track_inventory, shop_id
    ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.sync_product_availability();


-- 3. EXTEND public.order_items FOR GRANULAR REFUND / RESTOCK TRACKING
ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS refunded_quantity INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS restocked_quantity INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_order_items_refunded_qty') THEN
        ALTER TABLE public.order_items
            ADD CONSTRAINT chk_order_items_refunded_qty
            CHECK (refunded_quantity >= 0 AND refunded_quantity <= quantity);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_order_items_restocked_qty') THEN
        ALTER TABLE public.order_items
            ADD CONSTRAINT chk_order_items_restocked_qty
            CHECK (restocked_quantity >= 0 AND restocked_quantity <= quantity);
    END IF;
END $$;


-- 4. CREATE public.inventory_reservations TABLE (TTL CHECKOUT HOLDS)
CREATE TABLE IF NOT EXISTS public.inventory_reservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL
        REFERENCES public.orders(id) ON DELETE CASCADE,
    seller_order_id UUID
        REFERENCES public.seller_orders(id) ON DELETE CASCADE,
    product_id UUID NOT NULL
        REFERENCES public.products(id) ON DELETE RESTRICT,
    shop_id UUID
        REFERENCES public.shops(id) ON DELETE SET NULL,

    quantity INTEGER NOT NULL CHECK (quantity > 0),

    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'committed', 'released', 'expired')),

    expires_at TIMESTAMPTZ NOT NULL,
    committed_at TIMESTAMPTZ,
    released_at TIMESTAMPTZ,
    release_reason TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_inventory_reservations_order_product UNIQUE (order_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_reservations_active_expiry
    ON public.inventory_reservations(status, expires_at)
    WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_inventory_reservations_product_status
    ON public.inventory_reservations(product_id, status);

CREATE INDEX IF NOT EXISTS idx_inventory_reservations_shop_status
    ON public.inventory_reservations(shop_id, status);

CREATE INDEX IF NOT EXISTS idx_inventory_reservations_seller_order
    ON public.inventory_reservations(seller_order_id);

DROP TRIGGER IF EXISTS trg_inventory_reservations_updated_at ON public.inventory_reservations;
CREATE TRIGGER trg_inventory_reservations_updated_at
    BEFORE UPDATE ON public.inventory_reservations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- 5. CREATE IMMUTABLE APPEND-ONLY public.inventory_movements LEDGER
CREATE OR REPLACE FUNCTION public.enforce_inventory_movement_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Inventory movement ledger records are immutable and cannot be updated or deleted.';
END;
$$;

CREATE TABLE IF NOT EXISTS public.inventory_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    product_id UUID NOT NULL
        REFERENCES public.products(id) ON DELETE RESTRICT,
    shop_id UUID
        REFERENCES public.shops(id) ON DELETE SET NULL,

    movement_type TEXT NOT NULL
        CHECK (movement_type IN (
            'initial_stock',
            'reserve',
            'release',
            'expire',
            'deduct',
            'manual_adjustment',
            'bulk_update',
            'cancel_restock',
            'refund_restock',
            'return_restock',
            'reconciliation_fix'
        )),

    reason TEXT,

    quantity_delta INTEGER NOT NULL,
    reserved_delta INTEGER NOT NULL DEFAULT 0,

    quantity_before INTEGER NOT NULL CHECK (quantity_before >= 0),
    quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
    reserved_before INTEGER NOT NULL CHECK (reserved_before >= 0),
    reserved_after INTEGER NOT NULL CHECK (reserved_after >= 0),
    available_before INTEGER NOT NULL CHECK (available_before >= 0),
    available_after INTEGER NOT NULL CHECK (available_after >= 0),

    reference_type TEXT,
    reference_id TEXT,

    actor_id UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    actor_role TEXT,

    idempotency_key TEXT UNIQUE,
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_product_created
    ON public.inventory_movements(product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_shop_created
    ON public.inventory_movements(shop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_type_created
    ON public.inventory_movements(movement_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_reference
    ON public.inventory_movements(reference_type, reference_id)
    WHERE reference_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_inventory_movements_immutability ON public.inventory_movements;
CREATE TRIGGER trg_inventory_movements_immutability
    BEFORE UPDATE OR DELETE ON public.inventory_movements
    FOR EACH ROW EXECUTE FUNCTION public.enforce_inventory_movement_immutability();


-- 6. BACKFILL OPEN pending_payment ORDERS INTO ACTIVE RESERVATIONS + INITIAL LEDGER
DO $$
DECLARE
    v_pending RECORD;
    v_prod RECORD;
BEGIN
    -- Convert pre-Phase-6 pending_payment online orders (which had directly decremented quantity)
    -- into active reservations so quantity = physical on-hand and reserved_quantity = held stock.
    FOR v_pending IN
        SELECT
            o.id AS order_id,
            o.created_at,
            so.id AS seller_order_id,
            so.shop_id,
            oi.product_id,
            SUM(oi.quantity)::INTEGER AS qty
        FROM public.orders o
        JOIN public.seller_orders so ON so.order_id = o.id
        JOIN public.order_items oi ON oi.seller_order_id = so.id
        WHERE o.status = 'pending_payment'
          AND COALESCE(o.payment_method, 'cod') <> 'cod'
          AND so.status = 'pending'
          AND oi.product_id IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM public.inventory_reservations ir
              WHERE ir.order_id = o.id AND ir.product_id = oi.product_id
          )
        GROUP BY o.id, o.created_at, so.id, so.shop_id, oi.product_id
        ORDER BY oi.product_id ASC
    LOOP
        UPDATE public.products
        SET quantity = quantity + v_pending.qty,
            reserved_quantity = reserved_quantity + v_pending.qty,
            updated_at = NOW()
        WHERE id = v_pending.product_id;

        INSERT INTO public.inventory_reservations (
            order_id,
            seller_order_id,
            product_id,
            shop_id,
            quantity,
            status,
            expires_at,
            created_at
        ) VALUES (
            v_pending.order_id,
            v_pending.seller_order_id,
            v_pending.product_id,
            v_pending.shop_id,
            v_pending.qty,
            'active',
            v_pending.created_at + INTERVAL '15 minutes',
            v_pending.created_at
        )
        ON CONFLICT (order_id, product_id) DO NOTHING;
    END LOOP;

    -- Seed initial_stock ledger baseline for all products that have no ledger entries yet
    FOR v_prod IN
        SELECT p.id, p.shop_id, p.owner_id, p.quantity, p.reserved_quantity
        FROM public.products p
        WHERE NOT EXISTS (
            SELECT 1 FROM public.inventory_movements im WHERE im.product_id = p.id
        )
    LOOP
        INSERT INTO public.inventory_movements (
            product_id,
            shop_id,
            movement_type,
            reason,
            quantity_delta,
            reserved_delta,
            quantity_before,
            quantity_after,
            reserved_before,
            reserved_after,
            available_before,
            available_after,
            reference_type,
            reference_id,
            actor_id,
            actor_role,
            idempotency_key,
            notes
        ) VALUES (
            v_prod.id,
            v_prod.shop_id,
            'initial_stock',
            'phase6_baseline',
            v_prod.quantity,
            v_prod.reserved_quantity,
            0,
            v_prod.quantity,
            0,
            v_prod.reserved_quantity,
            0,
            GREATEST(0, v_prod.quantity - v_prod.reserved_quantity),
            'system',
            v_prod.id::TEXT,
            v_prod.owner_id,
            'system',
            'backfill:initial:' || v_prod.id::TEXT,
            'Phase 6 baseline inventory ledger snapshot'
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
    END LOOP;
END $$;


-- 7. ZERO-TRUST SECURITY & PERMISSIONS
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.inventory_reservations, public.inventory_movements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.inventory_reservations, public.inventory_movements TO service_role;
