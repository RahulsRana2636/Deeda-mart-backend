-- ============================================================================
-- DEEDA-MART: PHASE 9 - ATOMIC DOCUMENT NUMBERING & ISSUANCE RPCS
-- Migration: 002_documents_rpcs.sql
--
-- Features:
--   1. public.next_document_number_atomic: Consecutive FY-scoped <=16-char series
--   2. public.issue_document_atomic: Idempotent atomic document + line items + audit
--   3. public.record_document_event_atomic: Append-only audit + email_sent_at sync
--   4. Strict service_role-only EXECUTE permissions
-- ============================================================================

-- ============================================================================
-- 1. ATOMIC RULE 46(b) CONSECUTIVE DOCUMENT NUMBER GENERATOR
-- ============================================================================
CREATE OR REPLACE FUNCTION public.next_document_number_atomic(
    p_issuer_type TEXT,
    p_issuer_id UUID,
    p_document_type TEXT,
    p_financial_year CHAR(4),
    p_series_prefix VARCHAR(4)
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prefix TEXT;
    v_next_seq INTEGER;
    v_doc_number TEXT;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_prefix := UPPER(TRIM(p_series_prefix));
    IF v_prefix !~ '^[A-Z0-9-]{1,4}$' THEN
        RAISE EXCEPTION 'INVALID_SERIES_PREFIX: Prefix % must be 1-4 alphanumeric/hyphen chars.', v_prefix;
    END IF;

    IF p_financial_year !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'INVALID_FINANCIAL_YEAR: Financial year % must be 4 digits (e.g. 2627).', p_financial_year;
    END IF;

    INSERT INTO public.document_sequences (
        issuer_type, issuer_id, document_type, financial_year, series_prefix, last_sequence
    ) VALUES (
        p_issuer_type, p_issuer_id, p_document_type, p_financial_year, v_prefix, 0
    )
    ON CONFLICT (issuer_type, issuer_id, document_type, financial_year) DO NOTHING;

    UPDATE public.document_sequences
    SET last_sequence = last_sequence + 1,
        updated_at = NOW()
    WHERE issuer_type = p_issuer_type
      AND issuer_id = p_issuer_id
      AND document_type = p_document_type
      AND financial_year = p_financial_year
    RETURNING last_sequence INTO v_next_seq;

    -- Format: <PREFIX>/<FY>/<6-DIGIT> -> e.g. TI/2627/000001 (14 chars, max 16 under Rule 46(b))
    v_doc_number := v_prefix || '/' || p_financial_year || '/' || LPAD(v_next_seq::TEXT, 6, '0');
    IF LENGTH(v_doc_number) > 16 THEN
        -- Compact without padding if sequence exceeds 999,999
        v_doc_number := v_prefix || '/' || p_financial_year || '/' || v_next_seq::TEXT;
    END IF;

    IF LENGTH(v_doc_number) > 16 THEN
        RAISE EXCEPTION 'INVOICE_NUMBER_OVERFLOW: Generated number % exceeds 16-char GST Rule 46(b) limit.', v_doc_number;
    END IF;

    RETURN jsonb_build_object(
        'documentNumber', v_doc_number,
        'sequenceNumber', v_next_seq,
        'financialYear', p_financial_year
    );
END;
$$;

-- ============================================================================
-- 2. ATOMIC IDEMPOTENT DOCUMENT ISSUANCE
-- ============================================================================
CREATE OR REPLACE FUNCTION public.issue_document_atomic(
    p_idempotency_key TEXT,
    p_document_type TEXT,
    p_financial_year CHAR(4),
    p_series_prefix VARCHAR(4),
    p_issuer_type TEXT,
    p_issuer_id UUID,
    p_issuer_name TEXT,
    p_issuer_gstin VARCHAR(15) DEFAULT NULL,
    p_issuer_state_code CHAR(2) DEFAULT NULL,
    p_recipient_user_id UUID DEFAULT NULL,
    p_recipient_name TEXT DEFAULT 'Customer',
    p_recipient_gstin VARCHAR(15) DEFAULT NULL,
    p_order_id UUID DEFAULT NULL,
    p_seller_order_id UUID DEFAULT NULL,
    p_payment_id UUID DEFAULT NULL,
    p_transaction_id UUID DEFAULT NULL,
    p_refund_id UUID DEFAULT NULL,
    p_parent_document_id UUID DEFAULT NULL,
    p_currency CHAR(3) DEFAULT 'INR',
    p_subtotal_amount NUMERIC DEFAULT 0,
    p_discount_amount NUMERIC DEFAULT 0,
    p_shipping_amount NUMERIC DEFAULT 0,
    p_taxable_amount NUMERIC DEFAULT 0,
    p_cgst_amount NUMERIC DEFAULT 0,
    p_sgst_amount NUMERIC DEFAULT 0,
    p_igst_amount NUMERIC DEFAULT 0,
    p_total_tax_amount NUMERIC DEFAULT 0,
    p_grand_total_amount NUMERIC DEFAULT 0,
    p_place_of_supply_state TEXT DEFAULT NULL,
    p_place_of_supply_code CHAR(2) DEFAULT NULL,
    p_is_inter_state BOOLEAN DEFAULT FALSE,
    p_is_utgst BOOLEAN DEFAULT FALSE,
    p_is_gst_applicable BOOLEAN DEFAULT FALSE,
    p_snapshot_data JSONB DEFAULT '{}'::JSONB,
    p_content_hash TEXT DEFAULT '',
    p_line_items JSONB DEFAULT '[]'::JSONB,
    p_actor_id UUID DEFAULT NULL,
    p_actor_role TEXT DEFAULT 'system'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_existing RECORD;
    v_seq JSONB;
    v_doc_number TEXT;
    v_seq_num INTEGER;
    v_doc_id UUID;
    v_now TIMESTAMPTZ := NOW();
    v_enriched_snapshot JSONB;
    v_item RECORD;
    v_idx INTEGER := 0;
BEGIN
    SET LOCAL lock_timeout = '5s';

    -- 1. Idempotency Check (by idempotency_key first)
    SELECT * INTO v_existing
    FROM public.documents
    WHERE idempotency_key = p_idempotency_key
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'id', v_existing.id,
            'documentNumber', v_existing.document_number,
            'documentType', v_existing.document_type,
            'status', v_existing.status,
            'issuedAt', v_existing.issued_at,
            'isIdempotentReplay', TRUE
        );
    END IF;

    -- 2. Statutory 1-to-1 duplicate check by entity scope
    IF p_document_type = 'order_summary' AND p_order_id IS NOT NULL THEN
        SELECT * INTO v_existing FROM public.documents
        WHERE order_id = p_order_id AND document_type = 'order_summary' AND status = 'issued' LIMIT 1;
    ELSIF p_document_type IN ('seller_tax_invoice', 'seller_bill_of_supply', 'seller_retail_invoice') AND p_seller_order_id IS NOT NULL THEN
        SELECT * INTO v_existing FROM public.documents
        WHERE seller_order_id = p_seller_order_id
          AND document_type IN ('seller_tax_invoice', 'seller_bill_of_supply', 'seller_retail_invoice')
          AND status = 'issued'
        LIMIT 1;
    ELSIF p_document_type = 'payment_receipt' AND p_payment_id IS NOT NULL THEN
        SELECT * INTO v_existing FROM public.documents
        WHERE payment_id = p_payment_id
          AND COALESCE(transaction_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(p_transaction_id, '00000000-0000-0000-0000-000000000000'::UUID)
          AND document_type = 'payment_receipt'
          AND status = 'issued'
        LIMIT 1;
    ELSIF p_document_type IN ('credit_note', 'refund_receipt') AND p_refund_id IS NOT NULL THEN
        SELECT * INTO v_existing FROM public.documents
        WHERE refund_id = p_refund_id
          AND COALESCE(seller_order_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(p_seller_order_id, '00000000-0000-0000-0000-000000000000'::UUID)
          AND document_type = p_document_type
          AND status = 'issued'
        LIMIT 1;
    END IF;

    IF v_existing.id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'id', v_existing.id,
            'documentNumber', v_existing.document_number,
            'documentType', v_existing.document_type,
            'status', v_existing.status,
            'issuedAt', v_existing.issued_at,
            'isIdempotentReplay', TRUE
        );
    END IF;

    -- 3. Allocate consecutive FY-scoped document number inside transaction
    v_seq := public.next_document_number_atomic(
        p_issuer_type,
        p_issuer_id,
        p_document_type,
        p_financial_year,
        p_series_prefix
    );
    v_doc_number := v_seq->>'documentNumber';
    v_seq_num := (v_seq->>'sequenceNumber')::INTEGER;

    v_enriched_snapshot := COALESCE(p_snapshot_data, '{}'::JSONB) || jsonb_build_object(
        'documentNumber', v_doc_number,
        'financialYear', p_financial_year,
        'issuedAt', v_now
    );

    -- 4. Insert Document Record
    INSERT INTO public.documents (
        document_number, document_type, financial_year, sequence_number, status,
        issuer_type, issuer_id, issuer_name, issuer_gstin, issuer_state_code,
        recipient_user_id, recipient_name, recipient_gstin,
        order_id, seller_order_id, payment_id, transaction_id, refund_id, parent_document_id,
        currency, subtotal_amount, discount_amount, shipping_amount,
        taxable_amount, cgst_amount, sgst_amount, igst_amount, total_tax_amount, grand_total_amount,
        place_of_supply_state, place_of_supply_code, is_inter_state, is_utgst, is_gst_applicable,
        snapshot_data, content_hash, idempotency_key, issued_at
    ) VALUES (
        v_doc_number, p_document_type, p_financial_year, v_seq_num, 'issued',
        p_issuer_type, p_issuer_id, p_issuer_name, NULLIF(UPPER(TRIM(p_issuer_gstin)), ''), NULLIF(TRIM(p_issuer_state_code), ''),
        p_recipient_user_id, p_recipient_name, NULLIF(UPPER(TRIM(p_recipient_gstin)), ''),
        p_order_id, p_seller_order_id, p_payment_id, p_transaction_id, p_refund_id, p_parent_document_id,
        COALESCE(NULLIF(TRIM(p_currency), ''), 'INR'),
        COALESCE(p_subtotal_amount, 0), COALESCE(p_discount_amount, 0), COALESCE(p_shipping_amount, 0),
        COALESCE(p_taxable_amount, 0), COALESCE(p_cgst_amount, 0), COALESCE(p_sgst_amount, 0),
        COALESCE(p_igst_amount, 0), COALESCE(p_total_tax_amount, 0), COALESCE(p_grand_total_amount, 0),
        NULLIF(TRIM(p_place_of_supply_state), ''), NULLIF(TRIM(p_place_of_supply_code), ''),
        COALESCE(p_is_inter_state, FALSE), COALESCE(p_is_utgst, FALSE), COALESCE(p_is_gst_applicable, FALSE),
        v_enriched_snapshot, p_content_hash, p_idempotency_key, v_now
    ) RETURNING id INTO v_doc_id;

    -- 5. Insert Normalized Line Items
    IF p_line_items IS NOT NULL AND jsonb_typeof(p_line_items) = 'array' THEN
        FOR v_item IN
            SELECT
                NULLIF(TRIM(elem->>'orderItemId'), '')::UUID AS order_item_id,
                NULLIF(TRIM(elem->>'productId'), '')::UUID AS product_id,
                COALESCE(NULLIF(TRIM(elem->>'description'), ''), 'Item') AS description,
                NULLIF(TRIM(elem->>'sku'), '') AS sku,
                NULLIF(TRIM(elem->>'hsnCode'), '') AS hsn_code,
                GREATEST(1, COALESCE((elem->>'quantity')::INTEGER, 1)) AS quantity,
                COALESCE((elem->>'unitPrice')::NUMERIC, 0) AS unit_price,
                COALESCE((elem->>'discountAmount')::NUMERIC, 0) AS discount_amount,
                COALESCE((elem->>'taxableAmount')::NUMERIC, 0) AS taxable_amount,
                COALESCE((elem->>'gstRate')::NUMERIC, 0) AS gst_rate,
                COALESCE((elem->>'cgstAmount')::NUMERIC, 0) AS cgst_amount,
                COALESCE((elem->>'sgstAmount')::NUMERIC, 0) AS sgst_amount,
                COALESCE((elem->>'igstAmount')::NUMERIC, 0) AS igst_amount,
                COALESCE((elem->>'totalTaxAmount')::NUMERIC, 0) AS total_tax_amount,
                COALESCE((elem->>'lineTotal')::NUMERIC, 0) AS line_total
            FROM jsonb_array_elements(p_line_items) AS elem
        LOOP
            v_idx := v_idx + 1;
            INSERT INTO public.document_line_items (
                document_id, order_item_id, product_id, line_number, description, sku, hsn_code,
                quantity, unit_price, discount_amount, taxable_amount, gst_rate,
                cgst_amount, sgst_amount, igst_amount, total_tax_amount, line_total
            ) VALUES (
                v_doc_id, v_item.order_item_id, v_item.product_id, v_idx, v_item.description, v_item.sku, v_item.hsn_code,
                v_item.quantity, v_item.unit_price, v_item.discount_amount, v_item.taxable_amount, v_item.gst_rate,
                v_item.cgst_amount, v_item.sgst_amount, v_item.igst_amount, v_item.total_tax_amount, v_item.line_total
            );
        END LOOP;
    END IF;

    -- 6. Record Initial Audit Event & Parent Link Event
    INSERT INTO public.document_events (
        document_id, event_type, actor_id, actor_role, channel, metadata
    ) VALUES (
        v_doc_id, 'issued', p_actor_id, COALESCE(p_actor_role, 'system'), 'system',
        jsonb_build_object(
            'documentNumber', v_doc_number,
            'documentType', p_document_type,
            'financialYear', p_financial_year
        )
    );

    IF p_parent_document_id IS NOT NULL AND p_document_type = 'credit_note' THEN
        INSERT INTO public.document_events (
            document_id, event_type, actor_id, actor_role, channel, metadata
        ) VALUES (
            p_parent_document_id, 'credit_note_linked', p_actor_id, COALESCE(p_actor_role, 'system'), 'system',
            jsonb_build_object(
                'creditNoteId', v_doc_id,
                'creditNoteNumber', v_doc_number,
                'grandTotalAmount', p_grand_total_amount
            )
        );
    END IF;

    RETURN jsonb_build_object(
        'id', v_doc_id,
        'documentNumber', v_doc_number,
        'documentType', p_document_type,
        'status', 'issued',
        'issuedAt', v_now,
        'isIdempotentReplay', FALSE
    );
END;
$$;

-- ============================================================================
-- 3. RECORD DOCUMENT AUDIT EVENT ATOMIC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_document_event_atomic(
    p_document_id UUID,
    p_event_type TEXT,
    p_actor_id UUID DEFAULT NULL,
    p_actor_role TEXT DEFAULT 'system',
    p_channel TEXT DEFAULT 'api',
    p_ip_address TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL,
    p_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_event_id UUID;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    INSERT INTO public.document_events (
        document_id, event_type, actor_id, actor_role, channel, ip_address, user_agent, metadata
    ) VALUES (
        p_document_id, p_event_type, p_actor_id, COALESCE(p_actor_role, 'system'),
        COALESCE(p_channel, 'api'), p_ip_address, p_user_agent, COALESCE(p_metadata, '{}'::JSONB)
    ) RETURNING id INTO v_event_id;

    IF p_event_type = 'emailed' THEN
        UPDATE public.documents
        SET email_sent_at = COALESCE(email_sent_at, v_now),
            updated_at = v_now
        WHERE id = p_document_id;
    END IF;

    RETURN v_event_id;
END;
$$;

-- ============================================================================
-- 4. ZERO-TRUST FUNCTION PERMISSIONS
-- ============================================================================
REVOKE EXECUTE ON FUNCTION
    public.next_document_number_atomic(TEXT, UUID, TEXT, CHAR, VARCHAR),
    public.issue_document_atomic(
        TEXT, TEXT, CHAR, VARCHAR, TEXT, UUID, TEXT, VARCHAR, CHAR, UUID, TEXT, VARCHAR,
        UUID, UUID, UUID, UUID, UUID, UUID, CHAR, NUMERIC, NUMERIC, NUMERIC, NUMERIC,
        NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, CHAR, BOOLEAN, BOOLEAN, BOOLEAN,
        JSONB, TEXT, JSONB, UUID, TEXT
    ),
    public.record_document_event_atomic(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, JSONB)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.next_document_number_atomic(TEXT, UUID, TEXT, CHAR, VARCHAR),
    public.issue_document_atomic(
        TEXT, TEXT, CHAR, VARCHAR, TEXT, UUID, TEXT, VARCHAR, CHAR, UUID, TEXT, VARCHAR,
        UUID, UUID, UUID, UUID, UUID, UUID, CHAR, NUMERIC, NUMERIC, NUMERIC, NUMERIC,
        NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, CHAR, BOOLEAN, BOOLEAN, BOOLEAN,
        JSONB, TEXT, JSONB, UUID, TEXT
    ),
    public.record_document_event_atomic(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, JSONB)
TO service_role;
