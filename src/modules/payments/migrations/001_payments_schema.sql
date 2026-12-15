-- ============================================================================
-- DEEDA-MART: PAYMENTS MODULE SCHEMA MIGRATION (PHASE 6)
-- Razorpay Integration, Multi-Attempt Tracking, Webhook Ingestion & Financial Ledger
-- ============================================================================

-- 0. Ensure updated_at trigger function exists
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Ensure financial immutability trigger function exists
CREATE OR REPLACE FUNCTION public.enforce_transaction_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Financial transactions are immutable and cannot be deleted.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        -- Forbid altering core financial facts under ANY circumstance
        IF NEW.payment_id <> OLD.payment_id OR
           NEW.type <> OLD.type OR
           NEW.amount <> OLD.amount OR
           NEW.currency <> OLD.currency OR
           NEW.gateway <> OLD.gateway OR
           (NEW.payment_attempt_id IS DISTINCT FROM OLD.payment_attempt_id) OR
           (NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key) THEN
            RAISE EXCEPTION 'Core financial transaction details (amount, currency, payment_id, type, gateway) are immutable.';
        END IF;

        -- Forbid updating any settled transaction
        IF OLD.status IN ('succeeded', 'failed') THEN
            RAISE EXCEPTION 'Settled transactions cannot be updated. Record a new transaction instead.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 2. PAYMENTS TABLE (Parent Payment Obligation per Order)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    gateway VARCHAR(50) NOT NULL DEFAULT 'razorpay',
    gateway_order_id TEXT,
    gateway_payment_id TEXT,
    amount BIGINT NOT NULL CHECK (amount > 0),       -- In integer paise
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'processing',
            'authorized',
            'paid',
            'failed',
            'partially_refunded',
            'refunded',
            'cancelled'
        )),
    attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number > 0),
    failure_reason TEXT,
    paid_at TIMESTAMPTZ,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Unique constraint: exactly one active payment obligation record per order
    CONSTRAINT uq_payments_order_id UNIQUE (order_id),

    -- Integrity constraint ensuring amount & currency match parent order
    CONSTRAINT fk_payments_order_integrity
        FOREIGN KEY (order_id, user_id, amount, currency)
        REFERENCES public.orders(id, user_id, grand_total, currency)
        ON DELETE RESTRICT,

    CONSTRAINT uq_payments_id_amount_currency
        UNIQUE (id, amount, currency),

    CONSTRAINT uq_payments_id_currency
        UNIQUE (id, currency)
);

-- Idempotent helper columns in case table was created with earlier prototype
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS gateway_payment_id TEXT;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS attempt_number INTEGER DEFAULT 1;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS failure_reason TEXT;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS payment_method TEXT
    CHECK (payment_method IS NULL OR payment_method IN ('upi', 'card', 'netbanking', 'wallet', 'emi', 'cod'));

ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS payment_method TEXT
    CHECK (payment_method IS NULL OR payment_method IN ('upi', 'card', 'netbanking', 'wallet', 'emi', 'cod'));

CREATE INDEX IF NOT EXISTS idx_payments_user_id ON public.payments(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_gateway_order ON public.payments(gateway, gateway_order_id);
CREATE INDEX IF NOT EXISTS idx_payments_gateway_payment ON public.payments(gateway, gateway_payment_id);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
    BEFORE UPDATE ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. PAYMENT ATTEMPTS TABLE (Gateway Sessions & Customer Retries)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    amount BIGINT NOT NULL CHECK (amount > 0),
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
    gateway VARCHAR(50) NOT NULL DEFAULT 'razorpay',
    gateway_order_id TEXT,
    gateway_payment_id TEXT,
    status TEXT NOT NULL DEFAULT 'created'
        CHECK (status IN (
            'created',
            'initiated',
            'authorized',
            'succeeded',
            'failed',
            'cancelled',
            'expired'
        )),
    failure_code TEXT,
    failure_message TEXT,
    idempotency_key TEXT NOT NULL,
    gateway_response JSONB NOT NULL DEFAULT '{}'::JSONB,
    initiated_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (payment_id, attempt_number),
    UNIQUE (payment_id, idempotency_key),

    CONSTRAINT fk_payment_attempts_amount_currency
        FOREIGN KEY (payment_id, amount, currency)
        REFERENCES public.payments(id, amount, currency)
        ON DELETE RESTRICT,

    CONSTRAINT uq_payment_attempts_id_payment
        UNIQUE (id, payment_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_attempts_payment_id ON public.payment_attempts(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_status ON public.payment_attempts(status);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_gateway_order ON public.payment_attempts(gateway, gateway_order_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_attempts_gateway_payment
    ON public.payment_attempts(gateway, gateway_payment_id)
    WHERE gateway_payment_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_payment_attempts_updated_at ON public.payment_attempts;
CREATE TRIGGER trg_payment_attempts_updated_at
    BEFORE UPDATE ON public.payment_attempts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. TRANSACTIONS TABLE (Immutable Financial Ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    payment_attempt_id UUID,
    gateway VARCHAR(50) NOT NULL DEFAULT 'razorpay',
    gateway_transaction_id TEXT,
    type TEXT NOT NULL
        CHECK (type IN (
            'authorization',
            'capture',
            'refund',
            'void',
            'adjustment'
        )),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'succeeded',
            'failed'
        )),
    amount BIGINT NOT NULL CHECK (amount > 0),
    idempotency_key TEXT,
    gateway_response JSONB NOT NULL DEFAULT '{}'::JSONB,
    failure_code TEXT,
    failure_message TEXT,
    notes TEXT,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_transactions_payment_currency
        FOREIGN KEY (payment_id, currency)
        REFERENCES public.payments(id, currency)
        ON DELETE RESTRICT,

    CONSTRAINT fk_transactions_attempt_payment
        FOREIGN KEY (payment_attempt_id, payment_id)
        REFERENCES public.payment_attempts(id, payment_id)
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_transactions_payment_id ON public.transactions(payment_id);
CREATE INDEX IF NOT EXISTS idx_transactions_attempt_id ON public.transactions(payment_attempt_id);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON public.transactions(type);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON public.transactions(status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_gateway_reference
    ON public.transactions(gateway, gateway_transaction_id, type)
    WHERE gateway_transaction_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_idempotency
    ON public.transactions(payment_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_transactions_updated_at ON public.transactions;
CREATE TRIGGER trg_transactions_updated_at
    BEFORE UPDATE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_transactions_immutability ON public.transactions;
CREATE TRIGGER trg_transactions_immutability
    BEFORE UPDATE OR DELETE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.enforce_transaction_immutability();

-- ============================================================================
-- 5. PAYMENT WEBHOOK EVENTS TABLE (Idempotent Gateway Ingestion)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway VARCHAR(50) NOT NULL DEFAULT 'razorpay',
    gateway_event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    payment_id UUID REFERENCES public.payments(id) ON DELETE SET NULL,
    payment_attempt_id UUID REFERENCES public.payment_attempts(id) ON DELETE SET NULL,
    transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
    signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
    processing_status TEXT NOT NULL DEFAULT 'received'
        CHECK (processing_status IN (
            'received',
            'processing',
            'processed',
            'failed',
            'ignored'
        )),
    payload JSONB NOT NULL,
    raw_body TEXT,
    processing_attempts INTEGER NOT NULL DEFAULT 0 CHECK (processing_attempts >= 0),
    error_message TEXT,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_webhook_event_gateway_event UNIQUE (gateway, gateway_event_id)
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_payment_id ON public.payment_webhook_events(payment_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_status ON public.payment_webhook_events(processing_status);
CREATE INDEX IF NOT EXISTS idx_webhook_events_received_at ON public.payment_webhook_events(received_at DESC);

-- ============================================================================
-- 6. SECURITY: RLS & SERVICE ROLE PERMISSIONS
-- ============================================================================
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.payments,
    public.payment_attempts,
    public.transactions,
    public.payment_webhook_events
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.payments,
    public.payment_attempts,
    public.transactions,
    public.payment_webhook_events
TO service_role;
