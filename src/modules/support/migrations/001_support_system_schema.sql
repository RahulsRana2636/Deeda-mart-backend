-- ============================================================================
-- DEEDA-MART: PHASE 16 - CUSTOMER SUPPORT & COMMUNICATION SYSTEM
-- Migration: 001_support_system_schema.sql
--
-- Features:
--   1. Support tickets (`public.support_tickets`) with order/payment/return links,
--      priority, SLA due timestamp, assignment, escalation, and resolution metrics
--   2. Ticket conversation thread (`public.support_messages`) with internal notes
--   3. Ticket file attachments (`public.support_attachments`) linked to `media_assets`
--   4. Immutable status & resolution audit trail (`public.support_status_history`)
--   5. Multi-channel outbound delivery log (`public.communication_deliveries`)
--   6. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. SUPPORT TICKETS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.support_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number TEXT NOT NULL UNIQUE,

    user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    contact_name TEXT NOT NULL,
    contact_email TEXT NOT NULL,
    contact_phone TEXT,
    guest_access_token_hash TEXT,

    category TEXT NOT NULL
        CHECK (category IN (
            'order_issue',
            'payment_issue',
            'refund_issue',
            'delivery_shipping',
            'account_access',
            'product_inquiry',
            'technical_bug',
            'feedback',
            'other'
        )),

    priority TEXT NOT NULL DEFAULT 'normal'
        CHECK (priority IN ('low', 'normal', 'high', 'urgent')),

    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN (
            'open',
            'in_progress',
            'awaiting_customer',
            'awaiting_internal',
            'escalated',
            'resolved',
            'closed'
        )),

    source_channel TEXT NOT NULL DEFAULT 'web'
        CHECK (source_channel IN ('web', 'email', 'sms', 'whatsapp', 'admin_created')),

    subject TEXT NOT NULL,
    description TEXT NOT NULL,

    -- Optional linked domain entities
    order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
    payment_id UUID REFERENCES public.payments(id) ON DELETE SET NULL,
    return_id UUID REFERENCES public.return_requests(id) ON DELETE SET NULL,
    dispute_id UUID REFERENCES public.disputes(id) ON DELETE SET NULL,

    -- Assignment & Escalation
    assigned_admin_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ,
    escalated_at TIMESTAMPTZ,
    escalated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    escalation_reason TEXT,

    -- SLA & Resolution Metrics
    first_response_at TIMESTAMPTZ,
    sla_due_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    resolution_summary TEXT,
    resolution_time_minutes INTEGER CHECK (resolution_time_minutes IS NULL OR resolution_time_minutes >= 0),

    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_user_created
    ON public.support_tickets (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_priority
    ON public.support_tickets (status, priority, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_assigned_admin
    ON public.support_tickets (assigned_admin_id, status, created_at DESC)
    WHERE assigned_admin_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_category
    ON public.support_tickets (category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_order
    ON public.support_tickets (order_id)
    WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_payment
    ON public.support_tickets (payment_id)
    WHERE payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_return
    ON public.support_tickets (return_id)
    WHERE return_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_tickets_contact_email
    ON public.support_tickets (contact_email, created_at DESC);

DROP TRIGGER IF EXISTS trg_support_tickets_updated_at ON public.support_tickets;
CREATE TRIGGER trg_support_tickets_updated_at
    BEFORE UPDATE ON public.support_tickets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.support_tickets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.support_tickets TO service_role;


-- ============================================================================
-- 2. SUPPORT MESSAGES (CONVERSATION THREAD + INTERNAL ADMIN NOTES)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.support_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
    sender_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    sender_role TEXT NOT NULL
        CHECK (sender_role IN ('customer', 'guest', 'admin', 'system')),
    message_type TEXT NOT NULL DEFAULT 'reply'
        CHECK (message_type IN ('reply', 'internal_note', 'auto_response', 'status_change')),
    channel TEXT NOT NULL DEFAULT 'web'
        CHECK (channel IN ('web', 'email', 'sms', 'whatsapp', 'system')),
    body TEXT NOT NULL,
    is_internal BOOLEAN NOT NULL DEFAULT FALSE,
    external_message_id TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_messages_ticket_created
    ON public.support_messages (ticket_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_support_messages_sender
    ON public.support_messages (sender_id, created_at DESC)
    WHERE sender_id IS NOT NULL;

ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.support_messages FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.support_messages TO service_role;


-- ============================================================================
-- 3. SUPPORT ATTACHMENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.support_attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
    message_id UUID REFERENCES public.support_messages(id) ON DELETE CASCADE,
    media_asset_id UUID REFERENCES public.media_assets(id) ON DELETE SET NULL,
    file_url TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT,
    file_size_bytes BIGINT CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
    uploaded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_attachments_ticket
    ON public.support_attachments (ticket_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_support_attachments_message
    ON public.support_attachments (message_id)
    WHERE message_id IS NOT NULL;

ALTER TABLE public.support_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.support_attachments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.support_attachments TO service_role;


-- ============================================================================
-- 4. SUPPORT STATUS & RESOLUTION HISTORY (AUDIT TRAIL)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.support_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    actor_role TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL
        CHECK (action IN (
            'created',
            'status_changed',
            'priority_changed',
            'assigned',
            'escalated',
            'resolved',
            'reopened',
            'closed'
        )),
    from_value TEXT,
    to_value TEXT,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_status_history_ticket
    ON public.support_status_history (ticket_id, created_at ASC);

ALTER TABLE public.support_status_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.support_status_history FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.support_status_history TO service_role;


-- ============================================================================
-- 5. MULTI-CHANNEL COMMUNICATION DELIVERIES LOG
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.communication_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID REFERENCES public.support_tickets(id) ON DELETE SET NULL,
    user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    channel TEXT NOT NULL
        CHECK (channel IN ('email', 'in_app', 'sms', 'whatsapp')),
    recipient TEXT NOT NULL,
    template_key TEXT,
    status TEXT NOT NULL DEFAULT 'sent'
        CHECK (status IN ('queued', 'sent', 'failed', 'skipped_disabled')),
    provider_message_id TEXT,
    error_message TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_communication_deliveries_ticket
    ON public.communication_deliveries (ticket_id, created_at DESC)
    WHERE ticket_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_communication_deliveries_user
    ON public.communication_deliveries (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

ALTER TABLE public.communication_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.communication_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.communication_deliveries TO service_role;
