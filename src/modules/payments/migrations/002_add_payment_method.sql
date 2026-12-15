-- ============================================================================
-- DEEDA-MART: ADD PAYMENT METHOD & ATTEMPT AUDIT TRACKING
-- Migration 002: Adds payment_method column to payments and payment_attempts
-- ============================================================================

-- 1. Add payment_method to public.payments
-- Tracks the final authorized/captured payment method for the parent payment obligation
ALTER TABLE public.payments
ADD COLUMN IF NOT EXISTS payment_method TEXT
CHECK (
    payment_method IS NULL OR
    payment_method IN (
        'upi',
        'card',
        'netbanking',
        'wallet',
        'emi',
        'cod'
    )
);

-- 2. Add payment_method to public.payment_attempts
-- Preserves audit history of which payment method was attempted on each retry/gateway session
ALTER TABLE public.payment_attempts
ADD COLUMN IF NOT EXISTS payment_method TEXT
CHECK (
    payment_method IS NULL OR
    payment_method IN (
        'upi',
        'card',
        'netbanking',
        'wallet',
        'emi',
        'cod'
    )
);

-- 3. Indexes for analytical and reporting queries
CREATE INDEX IF NOT EXISTS idx_payments_payment_method ON public.payments(payment_method);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_payment_method ON public.payment_attempts(payment_method);
