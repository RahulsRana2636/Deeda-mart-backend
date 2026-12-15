-- Enable UUID extension if not already enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==========================================
-- 1. Users Table
-- ==========================================
CREATE TABLE IF NOT EXISTS public.users (
  id uuid NOT NULL DEFAULT extensions.uuid_generate_v4(),
  email text NOT NULL,
  password text NOT NULL,
  role text NULL DEFAULT 'user'::text,
  created_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT users_pkey PRIMARY KEY (id),
  CONSTRAINT users_email_key UNIQUE (email),
  CONSTRAINT users_role_check CHECK (
    (
      role = ANY (
        ARRAY[
          'admin'::text,
          'shopkeeper'::text,
          'user'::text,
          'wholesaler'::text
        ]
      )
    )
  )
) TABLESPACE pg_default;

-- ==========================================
-- 2. Profiles Table
-- ==========================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid NOT NULL,
  name text NULL,
  phone_number text NULL,
  address text NULL,
  avatar_url text NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT profiles_pkey PRIMARY KEY (id),
  CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES public.users (id) ON DELETE CASCADE
) TABLESPACE pg_default;

-- ==========================================
-- 3. Shops Table
-- ==========================================
CREATE TABLE IF NOT EXISTS public.shops (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name character varying(255) NOT NULL,
  location text NULL,
  category character varying(100) NULL,
  banner_url text NULL,
  owner_id uuid NOT NULL,
  is_active boolean NULL DEFAULT true,
  created_at timestamp without time zone NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT shops_pkey PRIMARY KEY (id),
  CONSTRAINT shops_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users (id) ON DELETE CASCADE,
  CONSTRAINT shops_id_owner_id_unique UNIQUE (id, owner_id)
) TABLESPACE pg_default;

-- ==========================================
-- 4. Wholesalers Table
-- ==========================================
CREATE TABLE IF NOT EXISTS public.wholesalers (
  id uuid NOT NULL DEFAULT extensions.uuid_generate_v4(),
  business_name text NOT NULL,
  gst_number text NULL,
  owner_id uuid NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  category text NULL,
  location text NULL,
  banner_url text NULL,
  CONSTRAINT wholesale_customers_pkey PRIMARY KEY (id),
  CONSTRAINT wholesalers_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users (id) ON DELETE SET NULL
) TABLESPACE pg_default;

-- ==========================================
-- 5. Products Table
-- ==========================================
CREATE TABLE IF NOT EXISTS public.products (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name character varying(255) NOT NULL,
  price numeric(10, 2) NOT NULL,
  quantity integer NULL DEFAULT 0,
  brand character varying(255) NULL,
  description text NULL,
  category character varying(100) NULL,
  image_url text NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  is_deleted boolean NULL DEFAULT false,
  owner_id uuid NOT NULL,
  color jsonb NULL DEFAULT '[]'::jsonb,
  size jsonb NULL DEFAULT '[]'::jsonb,
  weight numeric NULL,
  height numeric NULL,
  width numeric NULL,
  depth numeric NULL,
  discount_price numeric NULL DEFAULT 0,
  availability character varying(20) NULL DEFAULT 'In Stock'::character varying,
  shop_id uuid NULL,
  CONSTRAINT products_pkey PRIMARY KEY (id),
  CONSTRAINT products_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users (id) ON DELETE CASCADE,
  CONSTRAINT products_shop_owner_fkey FOREIGN KEY (shop_id, owner_id) REFERENCES public.shops (id, owner_id) ON DELETE RESTRICT,
  CONSTRAINT products_availability_check CHECK (
    (
      (availability)::text = ANY (
        (
          ARRAY[
            'In Stock'::character varying,
            'Out of Stock'::character varying
          ]
        )::text[]
      )
    )
  )
) TABLESPACE pg_default;

-- ==========================================
-- 6. Performance Indexes
-- ==========================================
CREATE INDEX IF NOT EXISTS idx_products_owner_id ON public.products(owner_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category);
CREATE INDEX IF NOT EXISTS idx_products_is_deleted ON public.products(is_deleted);
CREATE INDEX IF NOT EXISTS idx_products_shop_id ON public.products(shop_id);
CREATE INDEX IF NOT EXISTS idx_shops_owner_id ON public.shops(owner_id);
CREATE INDEX IF NOT EXISTS idx_wholesalers_owner_id ON public.wholesalers(owner_id);


CREATE TABLE public.carts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  user_id UUID NOT NULL UNIQUE
    REFERENCES public.users(id)
    ON DELETE CASCADE,

  created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
);

CREATE INDEX idx_carts_user_id
  ON public.carts(user_id);


CREATE TABLE public.cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  cart_id UUID NOT NULL
    REFERENCES public.carts(id)
    ON DELETE CASCADE,

  product_id UUID NOT NULL
    REFERENCES public.products(id)
    ON DELETE CASCADE,

  quantity INTEGER NOT NULL DEFAULT 1
    CHECK (quantity > 0),

  created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW(),

  CONSTRAINT cart_items_cart_product_unique
    UNIQUE (cart_id, product_id)
);

CREATE INDEX idx_cart_items_cart_id
  ON public.cart_items(cart_id);



CREATE TABLE public.addresses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    label VARCHAR(50) NOT NULL DEFAULT 'Home',
    recipient_name VARCHAR(100) NOT NULL,
    phone VARCHAR(20) NOT NULL,

    house_building VARCHAR(200) NOT NULL,
    street VARCHAR(200),
    landmark VARCHAR(200),
    locality VARCHAR(150),
    village VARCHAR(150),

    city VARCHAR(100) NOT NULL,
    district VARCHAR(100),
    state VARCHAR(100) NOT NULL,
    postal_code VARCHAR(20) NOT NULL,
    country VARCHAR(100) NOT NULL DEFAULT 'India',

    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,

    is_default BOOLEAN NOT NULL DEFAULT FALSE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT addresses_label_not_empty
        CHECK (LENGTH(TRIM(label)) > 0),

    CONSTRAINT addresses_recipient_not_empty
        CHECK (LENGTH(TRIM(recipient_name)) > 0),

    CONSTRAINT addresses_phone_not_empty
        CHECK (LENGTH(TRIM(phone)) > 0),

    CONSTRAINT addresses_house_not_empty
        CHECK (LENGTH(TRIM(house_building)) > 0),

    CONSTRAINT addresses_city_not_empty
        CHECK (LENGTH(TRIM(city)) > 0),

    CONSTRAINT addresses_state_not_empty
        CHECK (LENGTH(TRIM(state)) > 0),

    CONSTRAINT addresses_postal_code_not_empty
        CHECK (LENGTH(TRIM(postal_code)) > 0),

    CONSTRAINT addresses_country_not_empty
        CHECK (LENGTH(TRIM(country)) > 0),

    CONSTRAINT addresses_coordinates_valid
        CHECK (
            (latitude IS NULL AND longitude IS NULL)
            OR (
                latitude BETWEEN -90 AND 90
                AND longitude BETWEEN -180 AND 180
            )
        )
);

CREATE INDEX idx_addresses_user_id
    ON public.addresses (user_id);

CREATE UNIQUE INDEX uq_addresses_one_default_per_user
    ON public.addresses (user_id)
    WHERE is_default = TRUE;

-- Table Permissions for Supabase API roles
GRANT ALL ON TABLE public.addresses TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

-- Row Level Security
-- Note: If managing authorization at the Express API layer with service_role, RLS can be disabled:
ALTER TABLE public.addresses DISABLE ROW LEVEL SECURITY;
-- Alternatively, if RLS is enabled:
-- ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- DEEDA-MART: COMPLETE ORDERS & PAYMENTS SCHEMA (FINAL DDL)
-- Multi-Vendor Split Orders, Currency-Locked Ledgers & Zero-Trust Security
-- ============================================================================

-- 0.1 Shared updated_at timestamp trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 0.2 Strict Transaction Immutability Trigger Function
CREATE OR REPLACE FUNCTION public.enforce_transaction_immutability()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Financial transactions are immutable and cannot be deleted.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        -- Strictly forbid altering core financial facts under ANY circumstance
        IF NEW.payment_id <> OLD.payment_id OR
           NEW.type <> OLD.type OR
           NEW.amount <> OLD.amount OR
           NEW.currency <> OLD.currency OR
           NEW.gateway <> OLD.gateway OR
           (NEW.payment_attempt_id IS DISTINCT FROM OLD.payment_attempt_id) OR
           (NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key) THEN
            RAISE EXCEPTION 'Core financial transaction details (amount, currency, payment_id, payment_attempt_id, type, gateway, idempotency_key) are immutable.';
        END IF;

        -- Strictly forbid updating any settled transaction
        IF OLD.status IN ('succeeded', 'failed') THEN
            RAISE EXCEPTION 'Settled transactions cannot be updated. Record a new transaction instead.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;


-- ============================================================================
-- 1. ORDERS TABLE (Parent Checkout)
-- ============================================================================
CREATE TABLE public.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_number TEXT NOT NULL UNIQUE,

    user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,

    status TEXT NOT NULL DEFAULT 'pending_payment'
        CHECK (status IN (
            'pending_payment',
            'confirmed',
            'processing',
            'partially_shipped',
            'shipped',
            'partially_delivered',
            'delivered',
            'cancelled',
            'partially_cancelled'
        )),

    payment_status TEXT NOT NULL DEFAULT 'unpaid'
        CHECK (payment_status IN (
            'unpaid',
            'authorized',
            'paid',
            'failed',
            'refunded',
            'partially_refunded'
        )),

    currency CHAR(3) NOT NULL DEFAULT 'INR',

    subtotal BIGINT NOT NULL CHECK (subtotal >= 0),
    discount_total BIGINT NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
    shipping_total BIGINT NOT NULL DEFAULT 0 CHECK (shipping_total >= 0),
    tax_total BIGINT NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
    grand_total BIGINT NOT NULL CHECK (grand_total >= 0),

    shipping_address_id UUID
        REFERENCES public.addresses(id) ON DELETE SET NULL,

    -- Permanent delivery snapshot
    shipping_address_snapshot JSONB NOT NULL,

    customer_name TEXT NOT NULL,
    customer_phone TEXT,
    notes TEXT,

    -- Idempotency tracking
    idempotency_key TEXT NOT NULL,
    idempotency_hash TEXT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Idempotency uniqueness scoped per customer
    CONSTRAINT uq_orders_user_idempotency
        UNIQUE (user_id, idempotency_key),

    -- Composite unique key to enforce strict customer, amount & currency integrity on payments
    CONSTRAINT uq_orders_payment_reference
        UNIQUE (id, user_id, grand_total, currency),

    CONSTRAINT chk_orders_discount_valid
        CHECK (discount_total <= subtotal),

    CONSTRAINT chk_orders_grand_total
        CHECK (grand_total = subtotal - discount_total + shipping_total + tax_total)
);

CREATE INDEX idx_orders_user_id ON public.orders(user_id);
CREATE INDEX idx_orders_status ON public.orders(status);
CREATE INDEX idx_orders_created_at ON public.orders(created_at DESC);

CREATE TRIGGER trg_orders_updated_at
    BEFORE UPDATE ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 2. SELLER ORDERS TABLE (Per-Store Sub-Orders)
-- ============================================================================
CREATE TABLE public.seller_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seller_order_number TEXT NOT NULL UNIQUE,

    order_id UUID NOT NULL
        REFERENCES public.orders(id) ON DELETE RESTRICT,

    shop_id UUID NOT NULL,
    seller_id UUID NOT NULL,

    shop_name_snapshot TEXT NOT NULL,

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'confirmed',
            'processing',
            'shipped',
            'delivered',
            'cancelled',
            'returned'
        )),

    currency CHAR(3) NOT NULL DEFAULT 'INR',

    subtotal BIGINT NOT NULL CHECK (subtotal >= 0),
    discount_total BIGINT NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
    shipping_total BIGINT NOT NULL DEFAULT 0 CHECK (shipping_total >= 0),
    tax_total BIGINT NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
    total_amount BIGINT NOT NULL CHECK (total_amount >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (order_id, shop_id),

    -- Enforces that seller_id owns the shop associated with this sub-order
    CONSTRAINT fk_seller_orders_shop_owner
        FOREIGN KEY (shop_id, seller_id)
        REFERENCES public.shops(id, owner_id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_seller_orders_discount_valid
        CHECK (discount_total <= subtotal),

    CONSTRAINT chk_seller_orders_total
        CHECK (total_amount = subtotal - discount_total + shipping_total + tax_total)
);

CREATE INDEX idx_seller_orders_order_id ON public.seller_orders(order_id);
CREATE INDEX idx_seller_orders_shop_id ON public.seller_orders(shop_id);
CREATE INDEX idx_seller_orders_seller_id ON public.seller_orders(seller_id);
CREATE INDEX idx_seller_orders_status ON public.seller_orders(status);

CREATE TRIGGER trg_seller_orders_updated_at
    BEFORE UPDATE ON public.seller_orders
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 3. ORDER ITEMS TABLE (Purchased Products Snapshot)
-- ============================================================================
CREATE TABLE public.order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    seller_order_id UUID NOT NULL
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,

    product_id UUID
        REFERENCES public.products(id) ON DELETE SET NULL,

    product_name TEXT NOT NULL,
    product_sku TEXT,
    product_image_url TEXT,

    -- Customer option snapshot (size, color, etc.)
    selected_variant JSONB NOT NULL DEFAULT '{}'::JSONB,

    unit_price BIGINT NOT NULL CHECK (unit_price >= 0),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    discount_amount BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    tax_amount BIGINT NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    line_total BIGINT NOT NULL CHECK (line_total >= 0),

    currency CHAR(3) NOT NULL DEFAULT 'INR',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_order_items_discount_valid
        CHECK (discount_amount <= (unit_price * quantity)),

    CONSTRAINT chk_order_items_line_total
        CHECK (line_total = (unit_price * quantity) - discount_amount + tax_amount)
);

CREATE INDEX idx_order_items_seller_order_id ON public.order_items(seller_order_id);
CREATE INDEX idx_order_items_product_id ON public.order_items(product_id);


-- ============================================================================
-- 4. ORDER STATUS HISTORY TABLE (Audit Trail)
-- ============================================================================
CREATE TABLE public.order_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID
        REFERENCES public.orders(id) ON DELETE RESTRICT,

    seller_order_id UUID
        REFERENCES public.seller_orders(id) ON DELETE RESTRICT,

    previous_status TEXT,
    new_status TEXT NOT NULL,

    changed_by UUID
        REFERENCES public.users(id) ON DELETE SET NULL,

    reason TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_order_history_exclusive_target
        CHECK (
            (order_id IS NOT NULL AND seller_order_id IS NULL)
            OR
            (order_id IS NULL AND seller_order_id IS NOT NULL)
        )
);

CREATE INDEX idx_order_history_order_id ON public.order_status_history(order_id);
CREATE INDEX idx_order_history_seller_order_id ON public.order_status_history(seller_order_id);
CREATE INDEX idx_order_history_created_at ON public.order_status_history(created_at DESC);


-- ============================================================================
-- 5. PAYMENTS TABLE (Parent Payment Obligation)
-- ============================================================================
CREATE TABLE public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id UUID NOT NULL UNIQUE,
    user_id UUID NOT NULL,

    gateway TEXT NOT NULL DEFAULT 'razorpay',
    gateway_order_id TEXT,

    amount BIGINT NOT NULL CHECK (amount > 0),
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

    paid_at TIMESTAMPTZ,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Enforces customer, total amount and currency consistency with parent order at DB level
    CONSTRAINT fk_payments_order_integrity
        FOREIGN KEY (order_id, user_id, amount, currency)
        REFERENCES public.orders(id, user_id, grand_total, currency)
        ON DELETE RESTRICT,

    -- Composite unique key to enforce payment_attempts amount & currency integrity
    CONSTRAINT uq_payments_id_amount_currency
        UNIQUE (id, amount, currency),

    -- Composite unique key to enforce transactions currency integrity
    CONSTRAINT uq_payments_id_currency
        UNIQUE (id, currency)
);

CREATE INDEX idx_payments_user_id ON public.payments(user_id);
CREATE INDEX idx_payments_status ON public.payments(status);

CREATE UNIQUE INDEX idx_payments_gateway_order
    ON public.payments(gateway, gateway_order_id)
    WHERE gateway_order_id IS NOT NULL;

CREATE TRIGGER trg_payments_updated_at
    BEFORE UPDATE ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 6. PAYMENT ATTEMPTS TABLE (Gateway Sessions & Retries)
-- ============================================================================
CREATE TABLE public.payment_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    payment_id UUID NOT NULL,
    amount BIGINT NOT NULL CHECK (amount > 0),
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),

    gateway TEXT NOT NULL DEFAULT 'razorpay',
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

    -- Enforces that attempt amount & currency strictly match the parent payment
    CONSTRAINT fk_payment_attempts_amount_currency
        FOREIGN KEY (payment_id, amount, currency)
        REFERENCES public.payments(id, amount, currency)
        ON DELETE RESTRICT,

    -- Required for composite FK reference from transactions
    CONSTRAINT uq_payment_attempts_id_payment
        UNIQUE (id, payment_id)
);

CREATE INDEX idx_payment_attempts_payment_id ON public.payment_attempts(payment_id);
CREATE INDEX idx_payment_attempts_status ON public.payment_attempts(status);

-- Non-unique index permits customer retries on the same gateway order
CREATE INDEX idx_payment_attempts_gateway_order ON public.payment_attempts(gateway, gateway_order_id);

-- Unique index guarantees uniqueness of each gateway transaction attempt
CREATE UNIQUE INDEX idx_payment_attempts_gateway_payment
    ON public.payment_attempts(gateway, gateway_payment_id)
    WHERE gateway_payment_id IS NOT NULL;

CREATE TRIGGER trg_payment_attempts_updated_at
    BEFORE UPDATE ON public.payment_attempts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 7. TRANSACTIONS TABLE (Immutable Financial Ledger)
-- ============================================================================
CREATE TABLE public.transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    payment_id UUID NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'INR',

    payment_attempt_id UUID,

    gateway TEXT NOT NULL DEFAULT 'razorpay',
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

    -- Enforces currency integrity: transaction currency must match parent payment currency
    CONSTRAINT fk_transactions_payment_currency
        FOREIGN KEY (payment_id, currency)
        REFERENCES public.payments(id, currency)
        ON DELETE RESTRICT,

    -- Enforces that payment_attempt_id belongs to the same payment_id
    CONSTRAINT fk_transactions_attempt_payment
        FOREIGN KEY (payment_attempt_id, payment_id)
        REFERENCES public.payment_attempts(id, payment_id)
        ON DELETE RESTRICT
);

CREATE INDEX idx_transactions_payment_id ON public.transactions(payment_id);
CREATE INDEX idx_transactions_attempt_id ON public.transactions(payment_attempt_id);
CREATE INDEX idx_transactions_type ON public.transactions(type);
CREATE INDEX idx_transactions_status ON public.transactions(status);

-- Scoped by operation type so multi-stage lifecycles (auth vs capture vs refund) do not collide
CREATE UNIQUE INDEX idx_transactions_gateway_reference
    ON public.transactions(gateway, gateway_transaction_id, type)
    WHERE gateway_transaction_id IS NOT NULL;

CREATE UNIQUE INDEX idx_transactions_idempotency
    ON public.transactions(payment_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TRIGGER trg_transactions_updated_at
    BEFORE UPDATE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enforce financial immutability (blocks DELETE and prevents mutating core fields / settled records)
CREATE TRIGGER trg_transactions_immutability
    BEFORE UPDATE OR DELETE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.enforce_transaction_immutability();


-- ============================================================================
-- 8. PAYMENT WEBHOOK EVENTS TABLE (Idempotent Gateway Ingestion)
-- ============================================================================
CREATE TABLE public.payment_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    gateway TEXT NOT NULL DEFAULT 'razorpay',
    gateway_event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,

    payment_id UUID
        REFERENCES public.payments(id) ON DELETE SET NULL,

    payment_attempt_id UUID
        REFERENCES public.payment_attempts(id) ON DELETE SET NULL,

    transaction_id UUID
        REFERENCES public.transactions(id) ON DELETE SET NULL,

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

    processing_attempts INTEGER NOT NULL DEFAULT 0
        CHECK (processing_attempts >= 0),

    error_message TEXT,

    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (gateway, gateway_event_id)
);

CREATE INDEX idx_webhook_events_payment_id ON public.payment_webhook_events(payment_id);
CREATE INDEX idx_webhook_events_status ON public.payment_webhook_events(processing_status);
CREATE INDEX idx_webhook_events_received_at ON public.payment_webhook_events(received_at DESC);


-- ============================================================================
-- 9. ZERO-TRUST SUPABASE SECURITY & PERMISSIONS
-- ============================================================================

-- 9.1 Enable Row Level Security across all 8 tables
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;

-- 9.2 Revoke all direct client privileges from PUBLIC, anon, and authenticated
REVOKE ALL ON TABLE
    public.orders,
    public.seller_orders,
    public.order_items,
    public.order_status_history,
    public.payments,
    public.payment_attempts,
    public.transactions,
    public.payment_webhook_events
FROM PUBLIC, anon, authenticated;

-- 9.3 Grant exclusive privileges to the trusted backend service_role
GRANT ALL ON TABLE
    public.orders,
    public.seller_orders,
    public.order_items,
    public.order_status_history,
    public.payments,
    public.payment_attempts,
    public.transactions,
    public.payment_webhook_events
TO service_role;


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


-- ============================================================================
-- DEEDA-MART: PHASE 5 - IN-APP NOTIFICATIONS, PREFERENCES & RELIABLE OUTBOX
-- Migration: 002_in_app_notifications_schema.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    recipient_role TEXT NOT NULL
        CHECK (recipient_role IN ('customer', 'shopkeeper', 'wholesaler', 'admin')),

    category TEXT NOT NULL
        CHECK (category IN (
            'orders',
            'payments',
            'refunds',
            'returns',
            'inventory',
            'shops',
            'disputes',
            'platform',
            'account'
        )),

    event_name TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,

    priority TEXT NOT NULL DEFAULT 'normal'
        CHECK (priority IN ('low', 'normal', 'high', 'critical')),

    action_url TEXT,
    entity_type TEXT,
    entity_id TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,

    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    read_at TIMESTAMPTZ,

    idempotency_key TEXT UNIQUE,
    correlation_id TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
    ON public.notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON public.notifications (user_id, recipient_role, created_at DESC)
    WHERE is_read = FALSE;

CREATE INDEX IF NOT EXISTS idx_notifications_user_category
    ON public.notifications (user_id, category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_role_created
    ON public.notifications (user_id, recipient_role, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_correlation
    ON public.notifications (correlation_id)
    WHERE correlation_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_notifications_updated_at ON public.notifications;
CREATE TRIGGER trg_notifications_updated_at
    BEFORE UPDATE ON public.notifications
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;


CREATE TABLE IF NOT EXISTS public.notification_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    category TEXT NOT NULL
        CHECK (category IN (
            'orders',
            'payments',
            'refunds',
            'returns',
            'inventory',
            'shops',
            'disputes',
            'platform',
            'account'
        )),

    in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    realtime_toast_enabled BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_notification_preferences_user_category UNIQUE (user_id, category)
);

CREATE INDEX IF NOT EXISTS idx_notification_preferences_user
    ON public.notification_preferences (user_id);

DROP TRIGGER IF EXISTS trg_notification_preferences_updated_at ON public.notification_preferences;
CREATE TRIGGER trg_notification_preferences_updated_at
    BEFORE UPDATE ON public.notification_preferences
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_preferences FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.notification_preferences TO service_role;


CREATE TABLE IF NOT EXISTS public.notification_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    event_name TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::JSONB,

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'dead_letter')),

    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
    next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    last_error TEXT,
    idempotency_key TEXT UNIQUE,
    processed_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_due
    ON public.notification_outbox (status, next_retry_at)
    WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_notification_outbox_event_created
    ON public.notification_outbox (event_name, created_at DESC);

DROP TRIGGER IF EXISTS trg_notification_outbox_updated_at ON public.notification_outbox;
CREATE TRIGGER trg_notification_outbox_updated_at
    BEFORE UPDATE ON public.notification_outbox
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.notification_outbox TO service_role;


-- ============================================================================
-- DEEDA-MART: PHASE 7 - SHIPPING, COURIER & DELIVERY MANAGEMENT
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.shipments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shipment_number TEXT NOT NULL UNIQUE,
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    seller_order_id UUID NOT NULL REFERENCES public.seller_orders(id) ON DELETE RESTRICT,
    shop_id UUID NOT NULL,
    seller_id UUID NOT NULL,
    provider TEXT NOT NULL DEFAULT 'mock'
        CHECK (provider IN ('mock', 'shiprocket', 'nimbuspost', 'manual')),
    provider_shipment_id TEXT,
    provider_order_id TEXT,
    courier_code TEXT NOT NULL
        CHECK (courier_code IN ('delhivery', 'bluedart', 'dtdc', 'xpressbees', 'ecom_express', 'shadowfax')),
    courier_name TEXT NOT NULL,
    service_type TEXT NOT NULL DEFAULT 'surface'
        CHECK (service_type IN ('surface', 'express', 'same_day')),
    tracking_number TEXT NOT NULL UNIQUE,
    tracking_url TEXT NOT NULL,
    label_url TEXT,
    status TEXT NOT NULL DEFAULT 'label_created'
        CHECK (status IN (
            'label_created', 'pickup_scheduled', 'picked_up', 'in_transit',
            'out_for_delivery', 'delivery_failed', 'delivered',
            'rto_initiated', 'rto_delivered', 'cancelled'
        )),
    shipping_cost BIGINT NOT NULL DEFAULT 0 CHECK (shipping_cost >= 0),
    weight_grams INTEGER NOT NULL DEFAULT 500 CHECK (weight_grams > 0),
    dimensions_cm JSONB NOT NULL DEFAULT '{"length":20,"width":15,"height":10}'::JSONB,
    is_cod BOOLEAN NOT NULL DEFAULT FALSE,
    cod_amount BIGINT NOT NULL DEFAULT 0 CHECK (cod_amount >= 0),
    pickup_scheduled_at TIMESTAMPTZ,
    pickup_slot TEXT,
    pickup_token TEXT,
    picked_up_at TIMESTAMPTZ,
    estimated_delivery_at TIMESTAMPTZ NOT NULL,
    delivered_at TIMESTAMPTZ,
    delivery_attempts INTEGER NOT NULL DEFAULT 0 CHECK (delivery_attempts >= 0),
    max_delivery_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_delivery_attempts > 0),
    last_failure_reason TEXT,
    next_retry_at TIMESTAMPTZ,
    pod_image_url TEXT,
    pod_public_id TEXT,
    pod_receiver_name TEXT,
    pod_notes TEXT,
    pod_captured_at TIMESTAMPTZ,
    current_location TEXT,
    notes TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_shipments_shop_owner
        FOREIGN KEY (shop_id, seller_id)
        REFERENCES public.shops(id, owner_id)
        ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.shipment_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shipment_id UUID NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE RESTRICT,
    product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_shipment_items_shipment_order_item UNIQUE (shipment_id, order_item_id)
);

CREATE TABLE IF NOT EXISTS public.shipment_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shipment_id UUID NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    event_code TEXT NOT NULL,
    location TEXT,
    description TEXT NOT NULL,
    actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    actor_type TEXT NOT NULL DEFAULT 'system'
        CHECK (actor_type IN ('seller', 'admin', 'courier', 'webhook', 'system')),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.shipment_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider TEXT NOT NULL,
    provider_event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    shipment_id UUID REFERENCES public.shipments(id) ON DELETE SET NULL,
    tracking_number TEXT,
    signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
    processing_status TEXT NOT NULL DEFAULT 'received'
        CHECK (processing_status IN ('received', 'processing', 'processed', 'failed', 'ignored')),
    payload JSONB NOT NULL,
    error_message TEXT,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_shipment_webhook_provider_event UNIQUE (provider, provider_event_id)
);

ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.shipments, public.shipment_items, public.shipment_events, public.shipment_webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.shipments, public.shipment_items, public.shipment_events, public.shipment_webhook_events TO service_role;
