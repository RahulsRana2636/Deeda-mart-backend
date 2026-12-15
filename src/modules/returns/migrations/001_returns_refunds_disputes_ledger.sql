-- ============================================================================
-- DEEDA-MART: PHASE 8 - CANCELLATION, RETURNS, REFUNDS, DISPUTES & LEDGER
-- Migration: 001_returns_refunds_disputes_ledger.sql
--
-- Features:
--   1. Return policy columns on public.products & commission/policy on public.shops
--   2. Financial & return tracking columns on public.seller_orders & public.order_items
--   3. public.seller_balances & immutable append-only public.seller_ledger_entries
--   4. public.return_requests, public.return_items, public.return_evidence, public.return_events
--   5. public.refunds, public.refund_items & immutable public.refund_audit_logs
--   6. public.disputes, public.dispute_messages, public.dispute_evidence
--   7. Backfill of seller balances & commissions for existing paid/delivered orders
--   8. Zero-Trust RLS (service_role only)
-- ============================================================================

-- 0. Ensure set_updated_at() helper exists
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. EXTEND PRODUCTS, SHOPS, SELLER_ORDERS & ORDER_ITEMS
-- ============================================================================
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS is_returnable BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS return_window_days INTEGER NOT NULL DEFAULT 7,
    ADD COLUMN IF NOT EXISTS restock_on_return BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_return_window_days') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_return_window_days CHECK (return_window_days >= 0);
    END IF;
END $$;

ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS commission_rate_bps INTEGER NOT NULL DEFAULT 1000,
    ADD COLUMN IF NOT EXISTS default_return_window_days INTEGER NOT NULL DEFAULT 7;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shops_commission_rate_bps') THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_commission_rate_bps
            CHECK (commission_rate_bps >= 0 AND commission_rate_bps <= 10000);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shops_default_return_window_days') THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_default_return_window_days
            CHECK (default_return_window_days >= 0);
    END IF;
END $$;

ALTER TABLE public.seller_orders
    ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS returned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS commission_rate_bps INTEGER NOT NULL DEFAULT 1000,
    ADD COLUMN IF NOT EXISTS commission_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS net_seller_amount NUMERIC(14,2) NOT NULL DEFAULT 0;

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS returned_quantity INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS replaced_quantity INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_order_items_returned_qty') THEN
        ALTER TABLE public.order_items
            ADD CONSTRAINT chk_order_items_returned_qty
            CHECK (returned_quantity >= 0 AND returned_quantity <= quantity);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_order_items_replaced_qty') THEN
        ALTER TABLE public.order_items
            ADD CONSTRAINT chk_order_items_replaced_qty
            CHECK (replaced_quantity >= 0);
    END IF;
END $$;

-- ============================================================================
-- 2. SELLER BALANCES & IMMUTABLE SELLER LEDGER ENTRIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.seller_balances (
    shop_id UUID PRIMARY KEY
        REFERENCES public.shops(id) ON DELETE RESTRICT,
    seller_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    pending_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
    available_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
    reserved_for_refunds NUMERIC(14,2) NOT NULL DEFAULT 0,

    total_gross_sales NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_commission_charged NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_refunded NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_commission_reversed NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_settled NUMERIC(14,2) NOT NULL DEFAULT 0,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seller_balances_seller_id ON public.seller_balances(seller_id);

DROP TRIGGER IF EXISTS trg_seller_balances_updated_at ON public.seller_balances;
CREATE TRIGGER trg_seller_balances_updated_at
    BEFORE UPDATE ON public.seller_balances
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_seller_ledger_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Seller ledger entries are immutable and cannot be updated or deleted.';
END;
$$;

CREATE TABLE IF NOT EXISTS public.seller_ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL
        REFERENCES public.shops(id) ON DELETE RESTRICT,
    seller_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,

    order_id UUID
        REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    refund_id UUID,
    dispute_id UUID,

    entry_type TEXT NOT NULL
        CHECK (entry_type IN (
            'order_credit',
            'commission_debit',
            'refund_debit',
            'commission_reversal_credit',
            'replacement_cost_debit',
            'dispute_hold',
            'dispute_release',
            'manual_adjustment',
            'payout_debit'
        )),

    gross_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    commission_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    net_amount NUMERIC(14,2) NOT NULL,
    balance_after NUMERIC(14,2) NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    idempotency_key TEXT UNIQUE,
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seller_ledger_shop_created
    ON public.seller_ledger_entries(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seller_ledger_seller_created
    ON public.seller_ledger_entries(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seller_ledger_order_id
    ON public.seller_ledger_entries(order_id);
CREATE INDEX IF NOT EXISTS idx_seller_ledger_refund_id
    ON public.seller_ledger_entries(refund_id)
    WHERE refund_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_seller_ledger_immutability ON public.seller_ledger_entries;
CREATE TRIGGER trg_seller_ledger_immutability
    BEFORE UPDATE OR DELETE ON public.seller_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION public.enforce_seller_ledger_immutability();

-- ============================================================================
-- 3. RETURN REQUESTS, ITEMS, EVIDENCE & EVENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.return_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    return_number TEXT NOT NULL UNIQUE,

    order_id UUID NOT NULL
        REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID NOT NULL
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    shop_id UUID NOT NULL
        REFERENCES public.shops(id) ON DELETE RESTRICT,
    seller_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,

    resolution_type TEXT NOT NULL DEFAULT 'refund'
        CHECK (resolution_type IN ('refund', 'replacement', 'exchange')),

    reason_code TEXT NOT NULL
        CHECK (reason_code IN (
            'damaged_item',
            'defective_product',
            'wrong_item_delivered',
            'missing_parts_or_accessories',
            'size_or_fit_issue',
            'quality_not_as_expected',
            'no_longer_needed',
            'expired_or_spoiled',
            'other'
        )),
    reason_details TEXT,

    status TEXT NOT NULL DEFAULT 'requested'
        CHECK (status IN (
            'requested',
            'under_review',
            'approved',
            'rejected',
            'cancelled_by_customer',
            'pickup_scheduled',
            'in_transit',
            'received_by_seller',
            'inspected',
            'refund_initiated',
            'replacement_dispatched',
            'completed',
            'disputed',
            'overridden_approved'
        )),

    rejection_reason TEXT,
    seller_notes TEXT,
    admin_override_reason TEXT,
    overridden_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    overridden_at TIMESTAMPTZ,

    inspection_condition TEXT
        CHECK (inspection_condition IS NULL OR inspection_condition IN (
            'resellable',
            'damaged',
            'defective',
            'wrong_item',
            'missing_parts',
            'unopened'
        )),
    inspection_notes TEXT,
    inspected_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    inspected_at TIMESTAMPTZ,

    restock_eligible BOOLEAN NOT NULL DEFAULT FALSE,
    restock_applied BOOLEAN NOT NULL DEFAULT FALSE,

    reverse_courier_name TEXT,
    reverse_tracking_number TEXT,
    pickup_scheduled_at TIMESTAMPTZ,
    received_at TIMESTAMPTZ,

    replacement_shipment_id UUID
        REFERENCES public.shipments(id) ON DELETE SET NULL,
    replacement_notes TEXT,

    requested_refund_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (requested_refund_amount >= 0),
    approved_refund_amount NUMERIC(14,2) CHECK (approved_refund_amount IS NULL OR approved_refund_amount >= 0),
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    payout_destination JSONB NOT NULL DEFAULT '{}'::JSONB,
    idempotency_key TEXT NOT NULL,

    reviewed_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_return_requests_customer_idempotency
        UNIQUE (customer_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_return_requests_order_id ON public.return_requests(order_id);
CREATE INDEX IF NOT EXISTS idx_return_requests_seller_order_id ON public.return_requests(seller_order_id);
CREATE INDEX IF NOT EXISTS idx_return_requests_customer_created ON public.return_requests(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_return_requests_seller_status ON public.return_requests(seller_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_return_requests_status_created ON public.return_requests(status, created_at DESC);

DROP TRIGGER IF EXISTS trg_return_requests_updated_at ON public.return_requests;
CREATE TRIGGER trg_return_requests_updated_at
    BEFORE UPDATE ON public.return_requests
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.return_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    return_request_id UUID NOT NULL
        REFERENCES public.return_requests(id) ON DELETE CASCADE,
    order_item_id UUID NOT NULL
        REFERENCES public.order_items(id) ON DELETE RESTRICT,
    product_id UUID
        REFERENCES public.products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
    refundable_line_amount NUMERIC(14,2) NOT NULL CHECK (refundable_line_amount >= 0),
    replacement_product_id UUID
        REFERENCES public.products(id) ON DELETE SET NULL,
    replacement_variant JSONB NOT NULL DEFAULT '{}'::JSONB,
    restocked_quantity INTEGER NOT NULL DEFAULT 0 CHECK (restocked_quantity >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_return_items_request_order_item
        UNIQUE (return_request_id, order_item_id)
);

CREATE INDEX IF NOT EXISTS idx_return_items_return_request_id ON public.return_items(return_request_id);
CREATE INDEX IF NOT EXISTS idx_return_items_order_item_id ON public.return_items(order_item_id);

CREATE TABLE IF NOT EXISTS public.return_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    return_request_id UUID NOT NULL
        REFERENCES public.return_requests(id) ON DELETE CASCADE,
    uploaded_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    uploader_role TEXT NOT NULL DEFAULT 'customer'
        CHECK (uploader_role IN ('customer', 'shopkeeper', 'admin')),
    image_url TEXT NOT NULL,
    public_id TEXT,
    caption TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_return_evidence_return_request_id ON public.return_evidence(return_request_id);

CREATE TABLE IF NOT EXISTS public.return_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    return_request_id UUID NOT NULL
        REFERENCES public.return_requests(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    actor_id UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    actor_role TEXT NOT NULL DEFAULT 'system',
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_return_events_return_request_created
    ON public.return_events(return_request_id, created_at DESC);

-- ============================================================================
-- 4. DISPUTES, MESSAGES & EVIDENCE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.disputes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispute_number TEXT NOT NULL UNIQUE,

    order_id UUID NOT NULL
        REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    return_request_id UUID
        REFERENCES public.return_requests(id) ON DELETE RESTRICT,
    refund_id UUID,

    customer_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
    shop_id UUID
        REFERENCES public.shops(id) ON DELETE RESTRICT,
    seller_id UUID
        REFERENCES public.users(id) ON DELETE RESTRICT,

    category TEXT NOT NULL
        CHECK (category IN (
            'return_rejected',
            'refund_not_received',
            'partial_refund_dispute',
            'damaged_or_defective',
            'item_not_received',
            'wrong_item_or_exchange',
            'seller_unresponsive',
            'other'
        )),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    claimed_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (claimed_amount >= 0),
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN (
            'open',
            'under_review',
            'awaiting_seller',
            'awaiting_customer',
            'escalated',
            'resolved_customer_favor',
            'resolved_seller_favor',
            'resolved_partial_refund',
            'resolved_replacement',
            'closed'
        )),
    priority TEXT NOT NULL DEFAULT 'normal'
        CHECK (priority IN ('normal', 'high', 'urgent')),

    resolution_notes TEXT,
    resolved_amount NUMERIC(14,2) CHECK (resolved_amount IS NULL OR resolved_amount >= 0),
    resolved_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    override_return_decision BOOLEAN NOT NULL DEFAULT FALSE,

    idempotency_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_disputes_customer_idempotency
        UNIQUE (customer_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_disputes_order_id ON public.disputes(order_id);
CREATE INDEX IF NOT EXISTS idx_disputes_customer_created ON public.disputes(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_disputes_seller_status ON public.disputes(seller_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_disputes_status_priority ON public.disputes(status, priority, created_at DESC);

DROP TRIGGER IF EXISTS trg_disputes_updated_at ON public.disputes;
CREATE TRIGGER trg_disputes_updated_at
    BEFORE UPDATE ON public.disputes
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.dispute_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispute_id UUID NOT NULL
        REFERENCES public.disputes(id) ON DELETE CASCADE,
    sender_id UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    sender_role TEXT NOT NULL
        CHECK (sender_role IN ('customer', 'shopkeeper', 'admin', 'system')),
    message TEXT NOT NULL,
    is_internal_admin_note BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dispute_messages_dispute_created
    ON public.dispute_messages(dispute_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.dispute_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispute_id UUID NOT NULL
        REFERENCES public.disputes(id) ON DELETE CASCADE,
    message_id UUID
        REFERENCES public.dispute_messages(id) ON DELETE SET NULL,
    uploaded_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    uploader_role TEXT NOT NULL DEFAULT 'customer'
        CHECK (uploader_role IN ('customer', 'shopkeeper', 'admin')),
    image_url TEXT NOT NULL,
    public_id TEXT,
    caption TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dispute_evidence_dispute_id ON public.dispute_evidence(dispute_id);

-- ============================================================================
-- 5. REFUNDS, REFUND ITEMS & IMMUTABLE REFUND AUDIT LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.refunds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    refund_number TEXT NOT NULL UNIQUE,

    order_id UUID NOT NULL
        REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    payment_id UUID
        REFERENCES public.payments(id) ON DELETE RESTRICT,
    transaction_id UUID
        REFERENCES public.transactions(id) ON DELETE RESTRICT,
    return_request_id UUID
        REFERENCES public.return_requests(id) ON DELETE RESTRICT,
    dispute_id UUID
        REFERENCES public.disputes(id) ON DELETE RESTRICT,

    customer_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
    shop_id UUID
        REFERENCES public.shops(id) ON DELETE RESTRICT,
    seller_id UUID
        REFERENCES public.users(id) ON DELETE RESTRICT,

    refund_type TEXT NOT NULL
        CHECK (refund_type IN (
            'cancellation_full',
            'cancellation_partial',
            'return_full',
            'return_partial',
            'dispute_resolution',
            'admin_exception',
            'timeout_auto'
        )),

    refund_channel TEXT NOT NULL DEFAULT 'razorpay_original'
        CHECK (refund_channel IN (
            'razorpay_original',
            'cod_bank_payout',
            'manual_upi_bank',
            'store_credit'
        )),

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'processing',
            'succeeded',
            'failed',
            'exception',
            'cancelled'
        )),

    requested_amount NUMERIC(14,2) NOT NULL CHECK (requested_amount > 0),
    approved_amount NUMERIC(14,2) NOT NULL CHECK (approved_amount > 0),
    shipping_refund_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (shipping_refund_amount >= 0),
    commission_reversed_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (commission_reversed_amount >= 0),
    seller_debit_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (seller_debit_amount >= 0),
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    gateway VARCHAR(50) NOT NULL DEFAULT 'razorpay',
    gateway_refund_id TEXT,
    manual_payout_reference TEXT,
    payout_destination JSONB NOT NULL DEFAULT '{}'::JSONB,

    reason TEXT NOT NULL,
    failure_code TEXT,
    failure_message TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    restock_applied BOOLEAN NOT NULL DEFAULT FALSE,

    idempotency_key TEXT NOT NULL,

    requested_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    approved_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    processed_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    processed_at TIMESTAMPTZ,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_refunds_order_idempotency
        UNIQUE (order_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_refunds_order_id ON public.refunds(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refunds_customer_created ON public.refunds(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refunds_seller_created ON public.refunds(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refunds_status_created ON public.refunds(status, created_at DESC);

-- Prevent duplicate active refunds for the same return, dispute, or gateway refund ID
CREATE UNIQUE INDEX IF NOT EXISTS uq_refunds_active_return_request
    ON public.refunds(return_request_id)
    WHERE return_request_id IS NOT NULL AND status IN ('pending', 'processing', 'succeeded');

CREATE UNIQUE INDEX IF NOT EXISTS uq_refunds_active_dispute
    ON public.refunds(dispute_id)
    WHERE dispute_id IS NOT NULL AND status IN ('pending', 'processing', 'succeeded');

CREATE UNIQUE INDEX IF NOT EXISTS uq_refunds_gateway_refund_id
    ON public.refunds(gateway, gateway_refund_id)
    WHERE gateway_refund_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_refunds_updated_at ON public.refunds;
CREATE TRIGGER trg_refunds_updated_at
    BEFORE UPDATE ON public.refunds
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.refund_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    refund_id UUID NOT NULL
        REFERENCES public.refunds(id) ON DELETE CASCADE,
    order_item_id UUID NOT NULL
        REFERENCES public.order_items(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
    restock_applied BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_refund_items_refund_order_item
        UNIQUE (refund_id, order_item_id)
);

CREATE INDEX IF NOT EXISTS idx_refund_items_refund_id ON public.refund_items(refund_id);

CREATE OR REPLACE FUNCTION public.enforce_refund_audit_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Refund audit logs are immutable and cannot be updated or deleted.';
END;
$$;

CREATE TABLE IF NOT EXISTS public.refund_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    refund_id UUID NOT NULL
        REFERENCES public.refunds(id) ON DELETE RESTRICT,
    order_id UUID NOT NULL
        REFERENCES public.orders(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    actor_id UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    actor_role TEXT NOT NULL DEFAULT 'system',
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refund_audit_logs_refund_created
    ON public.refund_audit_logs(refund_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refund_audit_logs_order_created
    ON public.refund_audit_logs(order_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_refund_audit_logs_immutability ON public.refund_audit_logs;
CREATE TRIGGER trg_refund_audit_logs_immutability
    BEFORE UPDATE OR DELETE ON public.refund_audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.enforce_refund_audit_immutability();

-- Add deferred FKs for cross-references
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_seller_ledger_refund') THEN
        ALTER TABLE public.seller_ledger_entries
            ADD CONSTRAINT fk_seller_ledger_refund
            FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_seller_ledger_dispute') THEN
        ALTER TABLE public.seller_ledger_entries
            ADD CONSTRAINT fk_seller_ledger_dispute
            FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_disputes_refund') THEN
        ALTER TABLE public.disputes
            ADD CONSTRAINT fk_disputes_refund
            FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE SET NULL;
    END IF;
END $$;

-- ============================================================================
-- 6. BACKFILL SELLER BALANCES & COMMISSIONS FOR EXISTING SETTLED ORDERS
-- ============================================================================
INSERT INTO public.seller_balances (shop_id, seller_id, currency)
SELECT s.id, s.owner_id, 'INR'
FROM public.shops s
ON CONFLICT (shop_id) DO NOTHING;

DO $$
DECLARE
    v_so RECORD;
    v_comm_bps INTEGER;
    v_comm_amt NUMERIC(14,2);
    v_net_amt NUMERIC(14,2);
    v_curr_bal NUMERIC(14,2);
BEGIN
    FOR v_so IN
        SELECT
            so.id,
            so.order_id,
            so.shop_id,
            so.seller_id,
            so.total_amount,
            so.status AS so_status,
            o.payment_status,
            o.payment_method,
            COALESCE(sh.commission_rate_bps, 1000) AS shop_bps
        FROM public.seller_orders so
        JOIN public.orders o ON o.id = so.order_id
        JOIN public.shops sh ON sh.id = so.shop_id
        WHERE so.status NOT IN ('pending', 'payment_failed', 'cancelled', 'rejected')
          AND (o.payment_status IN ('paid', 'partially_refunded', 'refunded') OR so.status = 'delivered')
          AND NOT EXISTS (
              SELECT 1 FROM public.seller_ledger_entries sle
              WHERE sle.seller_order_id = so.id AND sle.entry_type = 'order_credit'
          )
        ORDER BY so.created_at ASC
    LOOP
        v_comm_bps := COALESCE(v_so.shop_bps, 1000);
        v_comm_amt := ROUND((v_so.total_amount::NUMERIC * v_comm_bps) / 10000.0, 2);
        v_net_amt := ROUND(v_so.total_amount::NUMERIC - v_comm_amt, 2);

        UPDATE public.seller_orders
        SET commission_rate_bps = v_comm_bps,
            commission_amount = v_comm_amt,
            net_seller_amount = v_net_amt
        WHERE id = v_so.id;

        INSERT INTO public.seller_balances (shop_id, seller_id, currency)
        VALUES (v_so.shop_id, v_so.seller_id, 'INR')
        ON CONFLICT (shop_id) DO NOTHING;

        UPDATE public.seller_balances
        SET available_balance = CASE WHEN v_so.so_status = 'delivered' THEN available_balance + v_net_amt ELSE available_balance END,
            pending_balance = CASE WHEN v_so.so_status <> 'delivered' THEN pending_balance + v_net_amt ELSE pending_balance END,
            total_gross_sales = total_gross_sales + v_so.total_amount::NUMERIC,
            total_commission_charged = total_commission_charged + v_comm_amt,
            updated_at = NOW()
        WHERE shop_id = v_so.shop_id
        RETURNING (available_balance + pending_balance) INTO v_curr_bal;

        INSERT INTO public.seller_ledger_entries (
            shop_id, seller_id, order_id, seller_order_id, entry_type,
            gross_amount, commission_amount, net_amount, balance_after,
            idempotency_key, notes
        ) VALUES (
            v_so.shop_id, v_so.seller_id, v_so.order_id, v_so.id, 'order_credit',
            v_so.total_amount::NUMERIC, v_comm_amt, v_net_amt, v_curr_bal,
            'backfill:order_credit:' || v_so.id::TEXT,
            'Phase 8 baseline seller sale credit & commission allocation'
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
    END LOOP;
END $$;

-- ============================================================================
-- 7. ZERO-TRUST ROW LEVEL SECURITY & SERVICE_ROLE GRANTS
-- ============================================================================
ALTER TABLE public.seller_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispute_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispute_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refund_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refund_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.seller_balances,
    public.seller_ledger_entries,
    public.return_requests,
    public.return_items,
    public.return_evidence,
    public.return_events,
    public.disputes,
    public.dispute_messages,
    public.dispute_evidence,
    public.refunds,
    public.refund_items,
    public.refund_audit_logs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.seller_balances,
    public.seller_ledger_entries,
    public.return_requests,
    public.return_items,
    public.return_evidence,
    public.return_events,
    public.disputes,
    public.dispute_messages,
    public.dispute_evidence,
    public.refunds,
    public.refund_items,
    public.refund_audit_logs
TO service_role;
