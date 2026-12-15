-- ============================================================================
-- DEEDA-MART: PHASE 9 - INVOICE & DOCUMENT MANAGEMENT + INDIAN GST SCHEMA
-- Migration: 001_documents_and_gst_schema.sql
--
-- Features:
--   1. Shop GST & business registration columns (`public.shops`)
--   2. Product HSN & GST slab columns (`public.products`)
--   3. Order, Seller-Order & Order-Item GST snapshot columns
--   4. Atomic Financial-Year-scoped document numbering (`public.document_sequences`)
--   5. Immutable document registry (`public.documents`) & normalized line items
--   6. Append-only document audit log (`public.document_events`)
--   7. Zero-Trust RLS (service_role only) & immutability triggers
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. EXTEND SHOPS WITH INDIAN GST & LEGAL BILLING PROFILE
-- ============================================================================
ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS legal_name TEXT,
    ADD COLUMN IF NOT EXISTS gstin VARCHAR(15),
    ADD COLUMN IF NOT EXISTS gst_registration_type TEXT NOT NULL DEFAULT 'unregistered',
    ADD COLUMN IF NOT EXISTS pan VARCHAR(10),
    ADD COLUMN IF NOT EXISTS state TEXT,
    ADD COLUMN IF NOT EXISTS state_code CHAR(2),
    ADD COLUMN IF NOT EXISTS registered_address TEXT,
    ADD COLUMN IF NOT EXISTS pincode VARCHAR(10),
    ADD COLUMN IF NOT EXISTS signature_url TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shops_gst_reg_type') THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_gst_reg_type
            CHECK (gst_registration_type IN ('regular', 'composition', 'unregistered'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shops_gstin_format') THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_gstin_format
            CHECK (
                gstin IS NULL
                OR UPPER(TRIM(gstin)) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'
            );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shops_pan_format') THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_pan_format
            CHECK (
                pan IS NULL
                OR UPPER(TRIM(pan)) ~ '^[A-Z]{5}[0-9]{4}[A-Z]{1}$'
            );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shops_state_code_format') THEN
        ALTER TABLE public.shops
            ADD CONSTRAINT chk_shops_state_code_format
            CHECK (
                state_code IS NULL
                OR state_code ~ '^[0-9]{2}$'
            );
    END IF;
END $$;

-- ============================================================================
-- 2. EXTEND PRODUCTS WITH HSN & GST TAX ATTRIBUTES
-- ============================================================================
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(8),
    ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_category TEXT NOT NULL DEFAULT 'taxable',
    ADD COLUMN IF NOT EXISTS is_tax_inclusive BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_hsn_format') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_hsn_format
            CHECK (
                hsn_code IS NULL
                OR TRIM(hsn_code) ~ '^[0-9]{4}([0-9]{2}){0,2}$'
            );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_gst_rate_slab') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_gst_rate_slab
            CHECK (gst_rate IN (0, 0.25, 3, 5, 12, 18, 28));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_tax_category') THEN
        ALTER TABLE public.products
            ADD CONSTRAINT chk_products_tax_category
            CHECK (tax_category IN ('taxable', 'exempt', 'nil_rated', 'non_gst'));
    END IF;
END $$;

-- ============================================================================
-- 3. EXTEND ORDERS, SELLER_ORDERS & ORDER_ITEMS WITH GST SNAPSHOTS
-- ============================================================================
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS buyer_gstin VARCHAR(15),
    ADD COLUMN IF NOT EXISTS buyer_business_name TEXT,
    ADD COLUMN IF NOT EXISTS place_of_supply_state TEXT,
    ADD COLUMN IF NOT EXISTS place_of_supply_code CHAR(2);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_buyer_gstin_format') THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT chk_orders_buyer_gstin_format
            CHECK (
                buyer_gstin IS NULL
                OR UPPER(TRIM(buyer_gstin)) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'
            );
    END IF;
END $$;

ALTER TABLE public.seller_orders
    ADD COLUMN IF NOT EXISTS seller_legal_name_snapshot TEXT,
    ADD COLUMN IF NOT EXISTS seller_gstin_snapshot VARCHAR(15),
    ADD COLUMN IF NOT EXISTS seller_pan_snapshot VARCHAR(10),
    ADD COLUMN IF NOT EXISTS seller_state_snapshot TEXT,
    ADD COLUMN IF NOT EXISTS seller_state_code_snapshot CHAR(2),
    ADD COLUMN IF NOT EXISTS seller_address_snapshot TEXT,
    ADD COLUMN IF NOT EXISTS seller_registration_type_snapshot TEXT NOT NULL DEFAULT 'unregistered',
    ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS shipping_taxable_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS shipping_gst_amount NUMERIC(14,2) NOT NULL DEFAULT 0;

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS hsn_code_snapshot VARCHAR(8),
    ADD COLUMN IF NOT EXISTS gst_rate_snapshot NUMERIC(5,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_category_snapshot TEXT NOT NULL DEFAULT 'taxable',
    ADD COLUMN IF NOT EXISTS is_tax_inclusive_snapshot BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(14,2) NOT NULL DEFAULT 0;

-- ============================================================================
-- 4. DOCUMENT SEQUENCES (ATOMIC RULE 46(b) FY-SCOPED NUMBERING)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.document_sequences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer_type TEXT NOT NULL CHECK (issuer_type IN ('platform', 'shop')),
    issuer_id UUID NOT NULL,
    document_type TEXT NOT NULL CHECK (document_type IN (
        'order_summary',
        'seller_tax_invoice',
        'seller_bill_of_supply',
        'seller_retail_invoice',
        'payment_receipt',
        'credit_note',
        'refund_receipt',
        'platform_commission_invoice'
    )),
    financial_year CHAR(4) NOT NULL CHECK (financial_year ~ '^[0-9]{4}$'),
    series_prefix VARCHAR(4) NOT NULL CHECK (series_prefix ~ '^[A-Z0-9-]+$'),
    last_sequence INTEGER NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_document_sequences_scope
        UNIQUE (issuer_type, issuer_id, document_type, financial_year)
);

DROP TRIGGER IF EXISTS trg_document_sequences_updated_at ON public.document_sequences;
CREATE TRIGGER trg_document_sequences_updated_at
    BEFORE UPDATE ON public.document_sequences
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. DOCUMENTS REGISTRY (IMMUTABLE STATUTORY & COMMERCIAL DOCUMENTS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_number VARCHAR(16) NOT NULL
        CHECK (LENGTH(document_number) <= 16 AND document_number ~ '^[A-Z0-9/-]+$'),
    document_type TEXT NOT NULL CHECK (document_type IN (
        'order_summary',
        'seller_tax_invoice',
        'seller_bill_of_supply',
        'seller_retail_invoice',
        'payment_receipt',
        'credit_note',
        'refund_receipt',
        'platform_commission_invoice'
    )),
    financial_year CHAR(4) NOT NULL CHECK (financial_year ~ '^[0-9]{4}$'),
    sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
    status TEXT NOT NULL DEFAULT 'issued'
        CHECK (status IN ('draft', 'issued', 'cancelled', 'superseded')),

    -- Issuer & Recipient
    issuer_type TEXT NOT NULL CHECK (issuer_type IN ('platform', 'shop')),
    issuer_id UUID NOT NULL,
    issuer_name TEXT NOT NULL,
    issuer_gstin VARCHAR(15),
    issuer_state_code CHAR(2),

    recipient_user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
    recipient_name TEXT NOT NULL,
    recipient_gstin VARCHAR(15),

    -- Linked Domain Entities
    order_id UUID
        REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    payment_id UUID
        REFERENCES public.payments(id) ON DELETE RESTRICT,
    transaction_id UUID
        REFERENCES public.transactions(id) ON DELETE RESTRICT,
    refund_id UUID
        REFERENCES public.refunds(id) ON DELETE RESTRICT,
    parent_document_id UUID
        REFERENCES public.documents(id) ON DELETE RESTRICT,

    -- Monetary & Tax Totals (INR)
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    subtotal_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (subtotal_amount >= 0),
    discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    shipping_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (shipping_amount >= 0),
    taxable_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (taxable_amount >= 0),
    cgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (cgst_amount >= 0),
    sgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (sgst_amount >= 0),
    igst_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (igst_amount >= 0),
    total_tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_tax_amount >= 0),
    grand_total_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (grand_total_amount >= 0),

    place_of_supply_state TEXT,
    place_of_supply_code CHAR(2),
    is_inter_state BOOLEAN NOT NULL DEFAULT FALSE,
    is_utgst BOOLEAN NOT NULL DEFAULT FALSE,
    is_gst_applicable BOOLEAN NOT NULL DEFAULT FALSE,

    -- Immutable Snapshot & Integrity Verification
    snapshot_data JSONB NOT NULL,
    content_hash TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,

    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    email_sent_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    cancellation_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_documents_issuer_fy_number
        UNIQUE (financial_year, issuer_type, issuer_id, document_number)
);

CREATE INDEX IF NOT EXISTS idx_documents_recipient_created
    ON public.documents(recipient_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_order_id
    ON public.documents(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_seller_order_id
    ON public.documents(seller_order_id)
    WHERE seller_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_documents_issuer_created
    ON public.documents(issuer_type, issuer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_type_fy
    ON public.documents(document_type, financial_year, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_parent_document_id
    ON public.documents(parent_document_id)
    WHERE parent_document_id IS NOT NULL;

-- Statutory 1-to-1 idempotency guards for active issued documents
CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_active_order_summary
    ON public.documents(order_id)
    WHERE document_type = 'order_summary' AND status = 'issued' AND order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_active_seller_invoice
    ON public.documents(seller_order_id)
    WHERE document_type IN ('seller_tax_invoice', 'seller_bill_of_supply', 'seller_retail_invoice')
      AND status = 'issued'
      AND seller_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_active_payment_receipt
    ON public.documents(payment_id, COALESCE(transaction_id, '00000000-0000-0000-0000-000000000000'::UUID))
    WHERE document_type = 'payment_receipt' AND status = 'issued' AND payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_active_refund_doc
    ON public.documents(refund_id, COALESCE(seller_order_id, '00000000-0000-0000-0000-000000000000'::UUID), document_type)
    WHERE document_type IN ('credit_note', 'refund_receipt') AND status = 'issued' AND refund_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_document_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Issued documents are immutable and cannot be deleted.';
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.status IN ('issued', 'cancelled', 'superseded') THEN
        IF NEW.document_number IS DISTINCT FROM OLD.document_number
           OR NEW.document_type IS DISTINCT FROM OLD.document_type
           OR NEW.financial_year IS DISTINCT FROM OLD.financial_year
           OR NEW.sequence_number IS DISTINCT FROM OLD.sequence_number
           OR NEW.issuer_id IS DISTINCT FROM OLD.issuer_id
           OR NEW.recipient_user_id IS DISTINCT FROM OLD.recipient_user_id
           OR NEW.taxable_amount IS DISTINCT FROM OLD.taxable_amount
           OR NEW.cgst_amount IS DISTINCT FROM OLD.cgst_amount
           OR NEW.sgst_amount IS DISTINCT FROM OLD.sgst_amount
           OR NEW.igst_amount IS DISTINCT FROM OLD.igst_amount
           OR NEW.total_tax_amount IS DISTINCT FROM OLD.total_tax_amount
           OR NEW.grand_total_amount IS DISTINCT FROM OLD.grand_total_amount
           OR NEW.snapshot_data IS DISTINCT FROM OLD.snapshot_data
           OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
           OR NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
            RAISE EXCEPTION 'Immutable financial/snapshot fields of issued document % cannot be altered.', OLD.document_number;
        END IF;

        IF OLD.status IN ('cancelled', 'superseded') AND NEW.status IS DISTINCT FROM OLD.status THEN
            RAISE EXCEPTION 'Terminal document % in status % cannot transition to %.', OLD.document_number, OLD.status, NEW.status;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_documents_updated_at ON public.documents;
CREATE TRIGGER trg_documents_updated_at
    BEFORE UPDATE ON public.documents
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_documents_immutability ON public.documents;
CREATE TRIGGER trg_documents_immutability
    BEFORE UPDATE OR DELETE ON public.documents
    FOR EACH ROW EXECUTE FUNCTION public.enforce_document_immutability();

-- ============================================================================
-- 6. DOCUMENT LINE ITEMS (NORMALIZED GST REPORTING LEDGER)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.document_line_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL
        REFERENCES public.documents(id) ON DELETE CASCADE,
    order_item_id UUID
        REFERENCES public.order_items(id) ON DELETE SET NULL,
    product_id UUID
        REFERENCES public.products(id) ON DELETE SET NULL,

    line_number INTEGER NOT NULL CHECK (line_number > 0),
    description TEXT NOT NULL,
    sku TEXT,
    hsn_code VARCHAR(8),
    quantity INTEGER NOT NULL CHECK (quantity > 0),

    unit_price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
    discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    taxable_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (taxable_amount >= 0),
    gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (gst_rate >= 0),
    cgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (cgst_amount >= 0),
    sgst_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (sgst_amount >= 0),
    igst_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (igst_amount >= 0),
    total_tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_tax_amount >= 0),
    line_total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_document_line_items_document_id
    ON public.document_line_items(document_id, line_number ASC);

-- ============================================================================
-- 7. DOCUMENT EVENTS (APPEND-ONLY AUDIT TRAIL)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.document_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL
        REFERENCES public.documents(id) ON DELETE RESTRICT,
    event_type TEXT NOT NULL CHECK (event_type IN (
        'issued',
        'downloaded',
        'emailed',
        'email_failed',
        'link_verified',
        'cancelled',
        'superseded',
        'credit_note_linked'
    )),
    actor_id UUID
        REFERENCES public.users(id) ON DELETE SET NULL,
    actor_role TEXT NOT NULL DEFAULT 'system',
    channel TEXT NOT NULL DEFAULT 'api',
    ip_address TEXT,
    user_agent TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_document_events_doc_created
    ON public.document_events(document_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.enforce_document_event_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Document audit events are immutable and cannot be updated or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_document_events_immutability ON public.document_events;
CREATE TRIGGER trg_document_events_immutability
    BEFORE UPDATE OR DELETE ON public.document_events
    FOR EACH ROW EXECUTE FUNCTION public.enforce_document_event_immutability();

-- ============================================================================
-- 8. ZERO-TRUST ROW LEVEL SECURITY & SERVICE_ROLE GRANTS
-- ============================================================================
ALTER TABLE public.document_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_line_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.document_sequences,
    public.documents,
    public.document_line_items,
    public.document_events
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.document_sequences,
    public.documents,
    public.document_line_items,
    public.document_events
TO service_role;
