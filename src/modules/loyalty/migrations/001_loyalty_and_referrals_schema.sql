-- ============================================================================
-- DEEDA-MART: PHASE 11 PART 2 - LOYALTY POINTS & REFERRAL REWARDS SCHEMA
-- Migration: 001_loyalty_and_referrals_schema.sql
--
-- Features:
--   1. Platform loyalty & referral program settings (`public.loyalty_program_settings`)
--   2. Per-user loyalty accounts & unique referral codes (`public.loyalty_accounts`)
--   3. Append-only immutable loyalty points ledger (`public.loyalty_ledger_entries`)
--   4. Referral tracking & reward attribution (`public.referrals`)
--   5. Atomic helper `ensure_loyalty_account`
--   6. Extends notifications categories with 'promotions' and 'loyalty'
--   7. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. LOYALTY & REFERRAL PROGRAM SETTINGS (SINGLETON)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.loyalty_program_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,

    points_per_100_inr INTEGER NOT NULL DEFAULT 1 CHECK (points_per_100_inr >= 0),
    point_value_inr NUMERIC(8, 2) NOT NULL DEFAULT 1.00 CHECK (point_value_inr > 0),
    min_redeem_points INTEGER NOT NULL DEFAULT 50 CHECK (min_redeem_points >= 1),
    max_redemption_percent NUMERIC(5, 2) NOT NULL DEFAULT 50.00
        CHECK (max_redemption_percent > 0 AND max_redemption_percent <= 100),
    points_expiry_days INTEGER NULL CHECK (points_expiry_days IS NULL OR points_expiry_days >= 1),

    referral_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    referral_min_order_amount BIGINT NOT NULL DEFAULT 499 CHECK (referral_min_order_amount >= 0),
    referrer_reward_points INTEGER NOT NULL DEFAULT 200 CHECK (referrer_reward_points >= 0),
    referee_reward_points INTEGER NOT NULL DEFAULT 100 CHECK (referee_reward_points >= 0),

    updated_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.loyalty_program_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_loyalty_program_settings_updated_at ON public.loyalty_program_settings;
CREATE TRIGGER trg_loyalty_program_settings_updated_at
    BEFORE UPDATE ON public.loyalty_program_settings
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. LOYALTY ACCOUNTS (ONE PER USER)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.loyalty_accounts (
    user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    referral_code VARCHAR(24) NOT NULL,

    available_points BIGINT NOT NULL DEFAULT 0 CHECK (available_points >= 0),
    pending_points BIGINT NOT NULL DEFAULT 0 CHECK (pending_points >= 0),
    lifetime_earned BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_earned >= 0),
    lifetime_redeemed BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_redeemed >= 0),

    tier TEXT NOT NULL DEFAULT 'bronze'
        CHECK (tier IN ('bronze', 'silver', 'gold', 'platinum')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_loyalty_accounts_referral_code UNIQUE (referral_code)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_accounts_referral_code
    ON public.loyalty_accounts (referral_code);

DROP TRIGGER IF EXISTS trg_loyalty_accounts_updated_at ON public.loyalty_accounts;
CREATE TRIGGER trg_loyalty_accounts_updated_at
    BEFORE UPDATE ON public.loyalty_accounts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. REFERRALS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.referrals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    referrer_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    referee_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    referral_code_used VARCHAR(24) NOT NULL,

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'qualified', 'rewarded', 'voided')),

    qualifying_order_id UUID NULL REFERENCES public.orders(id) ON DELETE SET NULL,
    referrer_reward_points INTEGER NOT NULL DEFAULT 0 CHECK (referrer_reward_points >= 0),
    referee_reward_points INTEGER NOT NULL DEFAULT 0 CHECK (referee_reward_points >= 0),

    qualified_at TIMESTAMPTZ NULL,
    rewarded_at TIMESTAMPTZ NULL,
    void_reason TEXT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_referrals_referee UNIQUE (referee_user_id),
    CONSTRAINT chk_referrals_no_self CHECK (referrer_user_id <> referee_user_id)
);

CREATE INDEX IF NOT EXISTS idx_referrals_referrer
    ON public.referrals (referrer_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_referrals_status
    ON public.referrals (status, qualifying_order_id);

DROP TRIGGER IF EXISTS trg_referrals_updated_at ON public.referrals;
CREATE TRIGGER trg_referrals_updated_at
    BEFORE UPDATE ON public.referrals
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. IMMUTABLE LOYALTY LEDGER ENTRIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.loyalty_ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    order_id UUID NULL REFERENCES public.orders(id) ON DELETE SET NULL,
    seller_order_id UUID NULL REFERENCES public.seller_orders(id) ON DELETE SET NULL,
    referral_id UUID NULL REFERENCES public.referrals(id) ON DELETE SET NULL,

    entry_type TEXT NOT NULL CHECK (
        entry_type IN (
            'earn_pending',
            'earn_credited',
            'earn_voided',
            'redeem_reserve',
            'redeem_confirm',
            'redeem_refund',
            'referral_bonus',
            'admin_adjustment',
            'expiry_debit'
        )
    ),
    points_delta BIGINT NOT NULL,
    balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
    inr_value BIGINT NOT NULL DEFAULT 0,

    status TEXT NOT NULL DEFAULT 'completed'
        CHECK (status IN ('pending', 'completed', 'voided')),

    idempotency_key TEXT NOT NULL,
    description TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_loyalty_ledger_idempotency UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_user_created
    ON public.loyalty_ledger_entries (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_order
    ON public.loyalty_ledger_entries (order_id)
    WHERE order_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_loyalty_ledger_updated_at ON public.loyalty_ledger_entries;
CREATE TRIGGER trg_loyalty_ledger_updated_at
    BEFORE UPDATE ON public.loyalty_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_loyalty_ledger_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'LOYALTY_LEDGER_IMMUTABLE: Loyalty ledger entries cannot be deleted.';
    END IF;

    IF OLD.status = 'completed' AND (
        NEW.user_id IS DISTINCT FROM OLD.user_id OR
        NEW.entry_type IS DISTINCT FROM OLD.entry_type OR
        NEW.points_delta IS DISTINCT FROM OLD.points_delta OR
        NEW.balance_after IS DISTINCT FROM OLD.balance_after OR
        NEW.inr_value IS DISTINCT FROM OLD.inr_value OR
        NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR
        NEW.status IS DISTINCT FROM OLD.status
    ) THEN
        RAISE EXCEPTION 'LOYALTY_LEDGER_IMMUTABLE: Completed loyalty ledger entries cannot be modified.';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_loyalty_ledger_immutable ON public.loyalty_ledger_entries;
CREATE TRIGGER trg_loyalty_ledger_immutable
    BEFORE UPDATE OR DELETE ON public.loyalty_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION public.enforce_loyalty_ledger_immutability();

-- ============================================================================
-- 5. ATOMIC HELPER: ENSURE LOYALTY ACCOUNT & REFERRAL CODE
-- ============================================================================
CREATE OR REPLACE FUNCTION public.ensure_loyalty_account(p_user_id UUID)
RETURNS public.loyalty_accounts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_acc public.loyalty_accounts;
    v_code VARCHAR(24);
    v_attempts INTEGER := 0;
BEGIN
    SELECT * INTO v_acc
    FROM public.loyalty_accounts
    WHERE user_id = p_user_id;

    IF FOUND THEN
        RETURN v_acc;
    END IF;

    LOOP
        v_attempts := v_attempts + 1;
        v_code := 'REF-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 8));

        BEGIN
            INSERT INTO public.loyalty_accounts (user_id, referral_code)
            VALUES (p_user_id, v_code)
            ON CONFLICT (user_id) DO NOTHING
            RETURNING * INTO v_acc;

            IF v_acc.user_id IS NOT NULL THEN
                RETURN v_acc;
            END IF;

            SELECT * INTO v_acc
            FROM public.loyalty_accounts
            WHERE user_id = p_user_id;

            IF FOUND THEN
                RETURN v_acc;
            END IF;
        EXCEPTION
            WHEN unique_violation THEN
                IF v_attempts >= 8 THEN
                    RAISE;
                END IF;
        END;
    END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_loyalty_account(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_loyalty_account(UUID) TO service_role;

-- ============================================================================
-- 6. EXTEND NOTIFICATION CATEGORIES WITH 'promotions' & 'loyalty'
-- ============================================================================
DO $$
DECLARE
    v_con RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'notifications') THEN
        FOR v_con IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'public.notifications'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%category%'
        LOOP
            EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS %I', v_con.conname);
        END LOOP;

        ALTER TABLE public.notifications
            ADD CONSTRAINT chk_notifications_category CHECK (
                category IN (
                    'orders',
                    'payments',
                    'refunds',
                    'returns',
                    'inventory',
                    'shops',
                    'disputes',
                    'platform',
                    'account',
                    'alerts',
                    'promotions',
                    'loyalty'
                )
            );
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'notification_preferences') THEN
        FOR v_con IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'public.notification_preferences'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%category%'
        LOOP
            EXECUTE format('ALTER TABLE public.notification_preferences DROP CONSTRAINT IF EXISTS %I', v_con.conname);
        END LOOP;

        ALTER TABLE public.notification_preferences
            ADD CONSTRAINT chk_notification_preferences_category CHECK (
                category IN (
                    'orders',
                    'payments',
                    'refunds',
                    'returns',
                    'inventory',
                    'shops',
                    'disputes',
                    'platform',
                    'account',
                    'alerts',
                    'promotions',
                    'loyalty'
                )
            );
    END IF;
END $$;

-- ============================================================================
-- 7. ZERO-TRUST RLS (SERVICE_ROLE ONLY)
-- ============================================================================
ALTER TABLE public.loyalty_program_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_ledger_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.loyalty_program_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.loyalty_accounts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.referrals FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.loyalty_ledger_entries FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.loyalty_program_settings TO service_role;
GRANT ALL ON public.loyalty_accounts TO service_role;
GRANT ALL ON public.referrals TO service_role;
GRANT ALL ON public.loyalty_ledger_entries TO service_role;
