-- ============================================================================
-- DEEDA-MART: PHASE 4 - EMAIL NOTIFICATION INFRASTRUCTURE
-- Migration: 001_email_notifications_schema.sql
--
-- Features:
--   1. Durable email delivery log & retry queue (`public.email_logs`)
--   2. Unique idempotency_key to prevent duplicate emails on webhook replays
--   3. Exponential backoff scheduling via next_retry_at & dead_letter state
--   4. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.email_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    event_name TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    recipient_role TEXT NOT NULL
        CHECK (recipient_role IN ('customer', 'shopkeeper', 'wholesaler', 'admin')),

    template_name TEXT NOT NULL,
    subject TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::JSONB,

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'dead_letter')),

    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
    next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    provider TEXT NOT NULL DEFAULT 'nodemailer',
    provider_message_id TEXT,
    last_error TEXT,

    idempotency_key TEXT UNIQUE,
    correlation_id TEXT,

    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_logs_retry_queue
    ON public.email_logs (status, next_retry_at)
    WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_email_logs_event_created
    ON public.email_logs (event_name, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_logs_recipient
    ON public.email_logs (recipient_email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_logs_correlation_id
    ON public.email_logs (correlation_id)
    WHERE correlation_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_email_logs_updated_at ON public.email_logs;
CREATE TRIGGER trg_email_logs_updated_at
    BEFORE UPDATE ON public.email_logs
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.email_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.email_logs TO service_role;
