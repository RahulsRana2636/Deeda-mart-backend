-- ============================================================================
-- DEEDA-MART: PHASE 17 - AUTHENTICATION, ACCOUNT & SECURITY ENHANCEMENTS
-- Migration: 001_phase17_auth_account_security_schema.sql
--
-- Features:
--   1. Extend public.users (nullable password for OAuth, email verification, deactivation)
--   2. Create public.user_oauth_accounts (Google OAuth linking)
--   3. Create public.email_verification_tokens
--   4. Create public.password_reset_tokens
--   5. Create public.user_sessions (rotating refresh token families + device info)
--   6. Create public.login_history (audit trail of sign-in attempts)
--   7. Create public.security_audit_logs (immutable security event log)
--   8. Zero-Trust RLS (service_role only)
-- ============================================================================

-- 1. Extend public.users
ALTER TABLE public.users
    ALTER COLUMN password DROP NOT NULL;

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deactivation_reason TEXT;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_status') THEN
        ALTER TABLE public.users DROP CONSTRAINT chk_users_status;
    END IF;
    ALTER TABLE public.users
        ADD CONSTRAINT chk_users_status
        CHECK (status IN ('active', 'suspended', 'banned', 'deactivated'));
END $$;

-- 2. OAuth Accounts
CREATE TABLE IF NOT EXISTS public.user_oauth_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('google')),
    provider_user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_user_oauth_provider_uid UNIQUE (provider, provider_user_id),
    CONSTRAINT uq_user_oauth_user_provider UNIQUE (user_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_user_oauth_user_id
    ON public.user_oauth_accounts (user_id);

-- 3. Email Verification Tokens
CREATE TABLE IF NOT EXISTS public.email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_verification_user_id
    ON public.email_verification_tokens (user_id, created_at DESC);

-- 4. Password Reset Tokens
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    ip_address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_user_id
    ON public.password_reset_tokens (user_id, created_at DESC);

-- 5. User Sessions (Rotating Refresh Tokens)
CREATE TABLE IF NOT EXISTS public.user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    refresh_token_hash TEXT NOT NULL UNIQUE,
    token_family_id UUID NOT NULL,
    user_agent TEXT,
    ip_address TEXT,
    device_label TEXT,
    last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    revoked_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_active
    ON public.user_sessions (user_id, revoked_at, expires_at);

CREATE INDEX IF NOT EXISTS idx_user_sessions_family
    ON public.user_sessions (token_family_id);

-- 6. Login History
CREATE TABLE IF NOT EXISTS public.login_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    email_attempted TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('password', 'google')),
    status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'blocked')),
    failure_reason TEXT,
    ip_address TEXT,
    user_agent TEXT,
    device_label TEXT,
    is_new_device BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_history_user_created
    ON public.login_history (user_id, created_at DESC);

-- 7. Security Audit Logs
CREATE TABLE IF NOT EXISTS public.security_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    target_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    ip_address TEXT,
    user_agent TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_target_created
    ON public.security_audit_logs (target_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_audit_event_created
    ON public.security_audit_logs (event_type, created_at DESC);

-- 8. Zero-Trust RLS (service_role only)
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'user_oauth_accounts',
        'email_verification_tokens',
        'password_reset_tokens',
        'user_sessions',
        'login_history',
        'security_audit_logs'
    ]
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
        EXECUTE format('DROP POLICY IF EXISTS "service_role_full_access_%s" ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY "service_role_full_access_%s" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
            tbl,
            tbl
        );
    END LOOP;
END $$;
