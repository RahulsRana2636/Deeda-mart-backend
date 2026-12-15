-- ============================================================================
-- DEEDA-MART: PHASE 12 - SELLER & ADMIN / DEEDA-MART FINANCIAL MANAGEMENT
-- Migration: 001_finance_schema.sql
--
-- Features:
--   1. Extend public.seller_balances with locked_settlement_balance & last_settled_at
--   2. Extend public.seller_ledger_entries with settlement_id & settlement/refund_adjustment types
--   3. public.platform_finance_settings (singleton config + atomic platform totals)
--   4. Immutable append-only public.platform_ledger_entries (Deeda-Mart earnings ledger)
--   5. Immutable append-only public.commission_rate_audit_logs
--   6. public.seller_payout_accounts (Bank / UPI destinations + verification)
--   7. public.settlement_requests & immutable public.settlement_audit_logs
--   8. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. EXTEND SELLER_BALANCES & SELLER_LEDGER_ENTRIES
-- ============================================================================
ALTER TABLE public.seller_balances
    ADD COLUMN IF NOT EXISTS locked_settlement_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_settled_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_seller_balances_locked_nonneg') THEN
        ALTER TABLE public.seller_balances
            ADD CONSTRAINT chk_seller_balances_locked_nonneg
            CHECK (locked_settlement_balance >= 0);
    END IF;
END $$;

ALTER TABLE public.seller_ledger_entries
    ADD COLUMN IF NOT EXISTS settlement_id UUID;

DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.seller_ledger_entries'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%entry_type%'
    LOOP
        EXECUTE format('ALTER TABLE public.seller_ledger_entries DROP CONSTRAINT IF EXISTS %I', v_con.conname);
    END LOOP;
END $$;

ALTER TABLE public.seller_ledger_entries
    ADD CONSTRAINT chk_seller_ledger_entry_type
    CHECK (entry_type IN (
        'order_credit',
        'commission_debit',
        'refund_debit',
        'commission_reversal_credit',
        'replacement_cost_debit',
        'dispute_hold',
        'dispute_release',
        'manual_adjustment',
        'refund_adjustment',
        'settlement_hold',
        'settlement_release',
        'payout_debit'
    ));

CREATE INDEX IF NOT EXISTS idx_seller_ledger_settlement_id
    ON public.seller_ledger_entries(settlement_id)
    WHERE settlement_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_seller_ledger_entry_type_created
    ON public.seller_ledger_entries(entry_type, created_at DESC);

-- ============================================================================
-- 2. PLATFORM FINANCE SETTINGS (SINGLETON)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_finance_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    default_commission_rate_bps INTEGER NOT NULL DEFAULT 1000
        CHECK (default_commission_rate_bps >= 0 AND default_commission_rate_bps <= 10000),
    min_settlement_amount NUMERIC(14,2) NOT NULL DEFAULT 500
        CHECK (min_settlement_amount >= 1),
    max_settlement_amount NUMERIC(14,2) NOT NULL DEFAULT 500000
        CHECK (max_settlement_amount >= min_settlement_amount),
    payout_modes_enabled JSONB NOT NULL DEFAULT '["bank_transfer","upi"]'::JSONB,
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    -- Atomic running Deeda-Mart platform totals (maintained exclusively via RPCs)
    total_commission_earned NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_commission_reversed NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_subsidies_borne NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_adjustments NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_payouts_settled NUMERIC(14,2) NOT NULL DEFAULT 0,
    net_platform_earnings NUMERIC(14,2) NOT NULL DEFAULT 0,

    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_finance_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_platform_finance_settings_updated_at ON public.platform_finance_settings;
CREATE TRIGGER trg_platform_finance_settings_updated_at
    BEFORE UPDATE ON public.platform_finance_settings
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. IMMUTABLE PLATFORM / DEEDA-MART LEDGER ENTRIES
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_platform_ledger_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Platform ledger entries are immutable and cannot be updated or deleted.';
END;
$$;

CREATE TABLE IF NOT EXISTS public.platform_ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_type TEXT NOT NULL
        CHECK (entry_type IN (
            'commission_earned',
            'commission_reversed',
            'subsidy_expense',
            'subsidy_reversed',
            'seller_payout_settled',
            'manual_adjustment',
            'refund_adjustment'
        )),
    direction TEXT NOT NULL
        CHECK (direction IN ('credit', 'debit')),

    order_id UUID REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    shop_id UUID REFERENCES public.shops(id) ON DELETE RESTRICT,
    seller_id UUID REFERENCES public.users(id) ON DELETE RESTRICT,
    refund_id UUID REFERENCES public.refunds(id) ON DELETE RESTRICT,
    settlement_id UUID,

    gross_order_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    commission_rate_bps INTEGER,
    amount NUMERIC(14,2) NOT NULL,
    earnings_impact NUMERIC(14,2) NOT NULL DEFAULT 0,
    net_earnings_after NUMERIC(14,2) NOT NULL DEFAULT 0,
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    idempotency_key TEXT UNIQUE,
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_ledger_created
    ON public.platform_ledger_entries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_ledger_type_created
    ON public.platform_ledger_entries(entry_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_ledger_shop_created
    ON public.platform_ledger_entries(shop_id, created_at DESC)
    WHERE shop_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_platform_ledger_order_id
    ON public.platform_ledger_entries(order_id)
    WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_platform_ledger_settlement_id
    ON public.platform_ledger_entries(settlement_id)
    WHERE settlement_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_platform_ledger_immutability ON public.platform_ledger_entries;
CREATE TRIGGER trg_platform_ledger_immutability
    BEFORE UPDATE OR DELETE ON public.platform_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION public.enforce_platform_ledger_immutability();

-- ============================================================================
-- 4. IMMUTABLE COMMISSION RATE AUDIT LOGS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_commission_audit_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Commission audit logs are immutable and cannot be updated or deleted.';
END;
$$;

CREATE TABLE IF NOT EXISTS public.commission_rate_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID REFERENCES public.shops(id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK (scope IN ('global_default', 'shop_override')),
    previous_rate_bps INTEGER NOT NULL,
    new_rate_bps INTEGER NOT NULL CHECK (new_rate_bps >= 0 AND new_rate_bps <= 10000),
    reason TEXT NOT NULL,
    changed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commission_audit_shop_created
    ON public.commission_rate_audit_logs(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_commission_audit_created
    ON public.commission_rate_audit_logs(created_at DESC);

DROP TRIGGER IF EXISTS trg_commission_audit_immutability ON public.commission_rate_audit_logs;
CREATE TRIGGER trg_commission_audit_immutability
    BEFORE UPDATE OR DELETE ON public.commission_rate_audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.enforce_commission_audit_immutability();

-- ============================================================================
-- 5. SELLER PAYOUT ACCOUNTS (BANK / UPI)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.seller_payout_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    seller_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    account_type TEXT NOT NULL CHECK (account_type IN ('bank_account', 'upi')),
    account_holder_name TEXT NOT NULL,
    bank_name TEXT,
    account_number TEXT,
    ifsc_code TEXT,
    upi_id TEXT,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    verification_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (verification_status IN ('pending', 'verified', 'rejected')),
    verified_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    verified_at TIMESTAMPTZ,
    rejection_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seller_payout_accounts_shop
    ON public.seller_payout_accounts(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seller_payout_accounts_seller
    ON public.seller_payout_accounts(seller_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_seller_payout_accounts_primary_shop
    ON public.seller_payout_accounts(shop_id)
    WHERE is_primary = TRUE;

DROP TRIGGER IF EXISTS trg_seller_payout_accounts_updated_at ON public.seller_payout_accounts;
CREATE TRIGGER trg_seller_payout_accounts_updated_at
    BEFORE UPDATE ON public.seller_payout_accounts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 6. SETTLEMENT REQUESTS & IMMUTABLE SETTLEMENT AUDIT LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.settlement_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    settlement_number TEXT NOT NULL UNIQUE,
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE RESTRICT,
    seller_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    payout_account_id UUID REFERENCES public.seller_payout_accounts(id) ON DELETE SET NULL,
    payout_destination_snapshot JSONB NOT NULL DEFAULT '{}'::JSONB,
    payout_method TEXT NOT NULL DEFAULT 'bank_transfer'
        CHECK (payout_method IN ('bank_transfer', 'upi', 'razorpayx')),

    requested_amount NUMERIC(14,2) NOT NULL CHECK (requested_amount > 0),
    approved_amount NUMERIC(14,2) CHECK (approved_amount IS NULL OR approved_amount > 0),
    payout_fee_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (payout_fee_amount >= 0),
    net_payout_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (net_payout_amount >= 0),
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    status TEXT NOT NULL DEFAULT 'requested'
        CHECK (status IN (
            'requested',
            'under_review',
            'approved',
            'processing',
            'completed',
            'rejected',
            'cancelled',
            'failed'
        )),

    gateway TEXT NOT NULL DEFAULT 'manual',
    payout_reference TEXT,
    seller_notes TEXT,
    admin_notes TEXT,
    rejection_reason TEXT,
    failure_reason TEXT,
    idempotency_key TEXT NOT NULL,

    requested_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    settled_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    settled_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_settlement_requests_shop_idempotency
        UNIQUE (shop_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_settlement_requests_shop_created
    ON public.settlement_requests(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_settlement_requests_seller_created
    ON public.settlement_requests(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_settlement_requests_status_created
    ON public.settlement_requests(status, created_at DESC);

DROP TRIGGER IF EXISTS trg_settlement_requests_updated_at ON public.settlement_requests;
CREATE TRIGGER trg_settlement_requests_updated_at
    BEFORE UPDATE ON public.settlement_requests
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_settlement_audit_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Settlement audit logs are immutable and cannot be updated or deleted.';
END;
$$;

CREATE TABLE IF NOT EXISTS public.settlement_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    settlement_id UUID NOT NULL REFERENCES public.settlement_requests(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    actor_role TEXT NOT NULL DEFAULT 'system',
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_settlement_audit_logs_settlement_created
    ON public.settlement_audit_logs(settlement_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_settlement_audit_immutability ON public.settlement_audit_logs;
CREATE TRIGGER trg_settlement_audit_immutability
    BEFORE UPDATE OR DELETE ON public.settlement_audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.enforce_settlement_audit_immutability();

-- Deferred FK constraints for settlement_id references
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_seller_ledger_settlement') THEN
        ALTER TABLE public.seller_ledger_entries
            ADD CONSTRAINT fk_seller_ledger_settlement
            FOREIGN KEY (settlement_id) REFERENCES public.settlement_requests(id) ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_platform_ledger_settlement') THEN
        ALTER TABLE public.platform_ledger_entries
            ADD CONSTRAINT fk_platform_ledger_settlement
            FOREIGN KEY (settlement_id) REFERENCES public.settlement_requests(id) ON DELETE RESTRICT;
    END IF;
END $$;

-- ============================================================================
-- 7. ZERO-TRUST ROW LEVEL SECURITY & SERVICE_ROLE GRANTS
-- ============================================================================
ALTER TABLE public.platform_finance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_rate_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_payout_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.platform_finance_settings,
    public.platform_ledger_entries,
    public.commission_rate_audit_logs,
    public.seller_payout_accounts,
    public.settlement_requests,
    public.settlement_audit_logs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.platform_finance_settings,
    public.platform_ledger_entries,
    public.commission_rate_audit_logs,
    public.seller_payout_accounts,
    public.settlement_requests,
    public.settlement_audit_logs
TO service_role;
