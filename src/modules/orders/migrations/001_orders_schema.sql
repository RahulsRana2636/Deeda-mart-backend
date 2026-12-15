-- ============================================================================
-- DEEDA-MART: ORDERS & PAYMENTS COMPLETE SCHEMA (PHASE 2 & 3)
-- Multi-Vendor Split Orders, Atomic RPC Transaction & Zero-Trust RLS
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
-- Ensure existing pre-migration 'orders' table is upgraded with missing columns
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'orders') THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'payment_status') THEN
            ALTER TABLE public.orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unpaid'
                CHECK (payment_status IN ('unpaid', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded'));
        END IF;

        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'idempotency_key') THEN
            ALTER TABLE public.orders ADD COLUMN idempotency_key TEXT;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'idempotency_hash') THEN
            ALTER TABLE public.orders ADD COLUMN idempotency_hash TEXT;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_orders_user_idempotency') THEN
            ALTER TABLE public.orders ADD CONSTRAINT uq_orders_user_idempotency UNIQUE (user_id, idempotency_key);
        END IF;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.orders (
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

CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at
    BEFORE UPDATE ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 2. SELLER ORDERS TABLE (Per-Store Sub-Orders)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.seller_orders (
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

CREATE INDEX IF NOT EXISTS idx_seller_orders_order_id ON public.seller_orders(order_id);
CREATE INDEX IF NOT EXISTS idx_seller_orders_shop_id ON public.seller_orders(shop_id);
CREATE INDEX IF NOT EXISTS idx_seller_orders_seller_id ON public.seller_orders(seller_id);
CREATE INDEX IF NOT EXISTS idx_seller_orders_status ON public.seller_orders(status);

DROP TRIGGER IF EXISTS trg_seller_orders_updated_at ON public.seller_orders;
CREATE TRIGGER trg_seller_orders_updated_at
    BEFORE UPDATE ON public.seller_orders
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 3. ORDER ITEMS TABLE (Purchased Products Snapshot)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.order_items (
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

CREATE INDEX IF NOT EXISTS idx_order_items_seller_order_id ON public.order_items(seller_order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON public.order_items(product_id);


-- ============================================================================
-- 4. ORDER STATUS HISTORY TABLE (Audit Trail)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.order_status_history (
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

CREATE INDEX IF NOT EXISTS idx_order_history_order_id ON public.order_status_history(order_id);
CREATE INDEX IF NOT EXISTS idx_order_history_seller_order_id ON public.order_status_history(seller_order_id);
CREATE INDEX IF NOT EXISTS idx_order_history_created_at ON public.order_status_history(created_at DESC);


-- ============================================================================
-- 5. PAYMENTS TABLE (Parent Payment Obligation)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payments (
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

CREATE INDEX IF NOT EXISTS idx_payments_user_id ON public.payments(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments(status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_gateway_order
    ON public.payments(gateway, gateway_order_id)
    WHERE gateway_order_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
    BEFORE UPDATE ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- 6. PAYMENT ATTEMPTS TABLE (Gateway Sessions & Retries)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_attempts (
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
-- 7. TRANSACTIONS TABLE (Immutable Financial Ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.transactions (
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
-- 8. PAYMENT WEBHOOK EVENTS TABLE (Idempotent Gateway Ingestion)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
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

CREATE INDEX IF NOT EXISTS idx_webhook_events_payment_id ON public.payment_webhook_events(payment_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_status ON public.payment_webhook_events(processing_status);
CREATE INDEX IF NOT EXISTS idx_webhook_events_received_at ON public.payment_webhook_events(received_at DESC);


-- ============================================================================
-- 9. ATOMIC ORDER CREATION RPC FUNCTION (PostgreSQL Transaction Engine)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_order_atomic(
    p_user_id UUID,
    p_shipping_address_id UUID,
    p_idempotency_key TEXT,
    p_idempotency_hash TEXT,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_existing_order JSONB;
    v_existing_hash TEXT;
    v_order_id UUID;
    v_order_number TEXT;
    v_cart_id UUID;
    v_cart_item RECORD;
    v_product RECORD;
    v_address RECORD;
    v_address_snapshot JSONB;
    v_customer_name TEXT;
    v_customer_phone TEXT;
    
    v_subtotal BIGINT := 0;
    v_discount_total BIGINT := 0;
    v_shipping_total BIGINT := 50; -- Standard INR (no extra 00 paise)
    v_tax_total BIGINT := 0;
    v_grand_total BIGINT := 0;
    
    v_seller_shop RECORD;
    v_seller_order_id UUID;
    v_seller_order_number TEXT;
    v_seller_subtotal BIGINT;
    v_seller_discount BIGINT;
    v_seller_shipping BIGINT;
    v_seller_total BIGINT;
    v_is_first_seller BOOLEAN := TRUE;
    
    v_item_line_total BIGINT;
    v_item_discount BIGINT;
    v_item_unit_price BIGINT;
    
    v_final_order JSONB;
BEGIN
    -- 1. Idempotency Check
    SELECT json_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'grandTotal', o.grand_total,
        'isIdempotentReplay', true
    ), o.idempotency_hash
    INTO v_existing_order, v_existing_hash
    FROM public.orders o
    WHERE o.user_id = p_user_id AND o.idempotency_key = p_idempotency_key;

    IF v_existing_order IS NOT NULL THEN
        IF v_existing_hash <> p_idempotency_hash THEN
            RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Idempotency key reuse with different parameters.';
        END IF;
        RETURN v_existing_order;
    END IF;

    -- 2. Validate Shipping Address
    SELECT a.*
    INTO v_address
    FROM public.addresses a
    WHERE a.id = p_shipping_address_id;

    IF v_address.id IS NULL THEN
        RAISE EXCEPTION 'INVALID_ADDRESS: Shipping address does not exist.';
    END IF;

    IF v_address.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Shipping address does not belong to this user.';
    END IF;

    v_address_snapshot := jsonb_build_object(
        'id', v_address.id,
        'recipientName', v_address.recipient_name,
        'phone', v_address.phone,
        'houseBuilding', v_address.house_building,
        'street', v_address.street,
        'landmark', v_address.landmark,
        'locality', v_address.locality,
        'village', v_address.village,
        'city', v_address.city,
        'district', v_address.district,
        'state', v_address.state,
        'postalCode', v_address.postal_code,
        'country', v_address.country
    );
    v_customer_name := v_address.recipient_name;
    v_customer_phone := v_address.phone;

    -- 3. Validate Cart
    SELECT c.id INTO v_cart_id
    FROM public.carts c
    WHERE c.user_id = p_user_id;

    IF v_cart_id IS NULL THEN
        RAISE EXCEPTION 'CART_NOT_FOUND: Active cart not found.';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.cart_items WHERE cart_id = v_cart_id) THEN
        RAISE EXCEPTION 'CART_EMPTY: Cannot checkout with an empty cart.';
    END IF;

    -- 4. Lock and Validate Products (Row-Level Locking for concurrency safety)
    FOR v_cart_item IN 
        SELECT ci.product_id, ci.quantity
        FROM public.cart_items ci
        WHERE ci.cart_id = v_cart_id
    LOOP
        SELECT p.*
        INTO v_product
        FROM public.products p
        WHERE p.id = v_cart_item.product_id
        FOR UPDATE; -- Row-level lock

        IF v_product.id IS NULL OR v_product.is_deleted = TRUE THEN
            RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % does not exist or has been removed.', v_cart_item.product_id;
        END IF;

        IF v_product.shop_id IS NULL THEN
            RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: Product % is not assigned to any shop.', v_product.name;
        END IF;

        IF v_product.availability <> 'In Stock' OR v_product.quantity IS NULL OR v_product.quantity < v_cart_item.quantity THEN
            RAISE EXCEPTION 'INSUFFICIENT_STOCK: Product % has insufficient stock. Available: %, Requested: %',
                v_product.name, COALESCE(v_product.quantity, 0), v_cart_item.quantity;
        END IF;

        -- Keep prices in standard INR (matching products.price)
        v_item_unit_price := ROUND(v_product.price)::BIGINT;
        IF v_product.discount_price IS NOT NULL AND v_product.discount_price > 0 AND v_product.discount_price < v_product.price THEN
            v_item_discount := (ROUND(v_product.price - v_product.discount_price)::BIGINT) * v_cart_item.quantity;
        ELSE
            v_item_discount := 0;
        END IF;

        v_item_line_total := (v_item_unit_price * v_cart_item.quantity) - v_item_discount;

        v_subtotal := v_subtotal + (v_item_unit_price * v_cart_item.quantity);
        v_discount_total := v_discount_total + v_item_discount;
    END LOOP;

    v_grand_total := v_subtotal - v_discount_total + v_shipping_total + v_tax_total;
    v_order_number := 'ORD-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    -- 5. Insert Parent Order
    INSERT INTO public.orders (
        order_number,
        user_id,
        status,
        payment_status,
        currency,
        subtotal,
        discount_total,
        shipping_total,
        tax_total,
        grand_total,
        shipping_address_id,
        shipping_address_snapshot,
        customer_name,
        customer_phone,
        notes,
        idempotency_key,
        idempotency_hash
    ) VALUES (
        v_order_number,
        p_user_id,
        'pending_payment',
        'unpaid',
        'INR',
        v_subtotal,
        v_discount_total,
        v_shipping_total,
        v_tax_total,
        v_grand_total,
        v_address.id,
        v_address_snapshot,
        v_customer_name,
        v_customer_phone,
        p_notes,
        p_idempotency_key,
        p_idempotency_hash
    ) RETURNING id INTO v_order_id;

    -- 6. Insert Order Status History for Parent Order
    INSERT INTO public.order_status_history (
        order_id,
        previous_status,
        new_status,
        changed_by,
        reason
    ) VALUES (
        v_order_id,
        NULL,
        'pending_payment',
        p_user_id,
        'Order placed by customer at checkout'
    );

    -- 7. Group items by distinct shop and create seller_orders + order_items
    FOR v_seller_shop IN
        SELECT DISTINCT p.shop_id, s.name as shop_name, s.owner_id as seller_id
        FROM public.cart_items ci
        JOIN public.products p ON p.id = ci.product_id
        JOIN public.shops s ON s.id = p.shop_id
        WHERE ci.cart_id = v_cart_id
    LOOP
        v_seller_subtotal := 0;
        v_seller_discount := 0;

        -- Sum seller subtotal and discount
        FOR v_cart_item IN
            SELECT ci.quantity, p.price, p.discount_price
            FROM public.cart_items ci
            JOIN public.products p ON p.id = ci.product_id
            WHERE ci.cart_id = v_cart_id AND p.shop_id = v_seller_shop.shop_id
        LOOP
            v_item_unit_price := ROUND(v_cart_item.price)::BIGINT;
            IF v_cart_item.discount_price IS NOT NULL AND v_cart_item.discount_price > 0 AND v_cart_item.discount_price < v_cart_item.price THEN
                v_item_discount := (ROUND(v_cart_item.price - v_cart_item.discount_price)::BIGINT) * v_cart_item.quantity;
            ELSE
                v_item_discount := 0;
            END IF;

            v_seller_subtotal := v_seller_subtotal + (v_item_unit_price * v_cart_item.quantity);
            v_seller_discount := v_seller_discount + v_item_discount;
        END LOOP;

        -- Allocate shipping fee (first seller order carries the ₹50 delivery charge)
        IF v_is_first_seller THEN
            v_seller_shipping := v_shipping_total;
            v_is_first_seller := FALSE;
        ELSE
            v_seller_shipping := 0;
        END IF;

        v_seller_total := v_seller_subtotal - v_seller_discount + v_seller_shipping;
        v_seller_order_number := v_order_number || '-' || UPPER(SUBSTRING(v_seller_shop.shop_name FROM 1 FOR 3));

        INSERT INTO public.seller_orders (
            seller_order_number,
            order_id,
            shop_id,
            seller_id,
            shop_name_snapshot,
            status,
            currency,
            subtotal,
            discount_total,
            shipping_total,
            tax_total,
            total_amount
        ) VALUES (
            v_seller_order_number,
            v_order_id,
            v_seller_shop.shop_id,
            v_seller_shop.seller_id,
            v_seller_shop.shop_name,
            'pending',
            'INR',
            v_seller_subtotal,
            v_seller_discount,
            v_seller_shipping,
            0,
            v_seller_total
        ) RETURNING id INTO v_seller_order_id;

        -- Insert Status History for Seller Order
        INSERT INTO public.order_status_history (
            seller_order_id,
            previous_status,
            new_status,
            changed_by,
            reason
        ) VALUES (
            v_seller_order_id,
            NULL,
            'pending',
            p_user_id,
            'Seller order created upon checkout'
        );

        -- Insert order items under this seller order & Decrement inventory
        FOR v_cart_item IN
            SELECT ci.product_id, ci.quantity, p.name, p.image_url, p.price, p.discount_price, p.color, p.size
            FROM public.cart_items ci
            JOIN public.products p ON p.id = ci.product_id
            WHERE ci.cart_id = v_cart_id AND p.shop_id = v_seller_shop.shop_id
        LOOP
            v_item_unit_price := ROUND(v_cart_item.price)::BIGINT;
            IF v_cart_item.discount_price IS NOT NULL AND v_cart_item.discount_price > 0 AND v_cart_item.discount_price < v_cart_item.price THEN
                v_item_discount := (ROUND(v_cart_item.price - v_cart_item.discount_price)::BIGINT) * v_cart_item.quantity;
            ELSE
                v_item_discount := 0;
            END IF;

            v_item_line_total := (v_item_unit_price * v_cart_item.quantity) - v_item_discount;

            INSERT INTO public.order_items (
                seller_order_id,
                product_id,
                product_name,
                product_image_url,
                selected_variant,
                unit_price,
                quantity,
                discount_amount,
                tax_amount,
                line_total,
                currency
            ) VALUES (
                v_seller_order_id,
                v_cart_item.product_id,
                v_cart_item.name,
                v_cart_item.image_url,
                jsonb_build_object('color', v_cart_item.color, 'size', v_cart_item.size),
                v_item_unit_price,
                v_cart_item.quantity,
                v_item_discount,
                0,
                v_item_line_total,
                'INR'
            );

            -- Atomic Inventory Decrement
            UPDATE public.products
            SET quantity = quantity - v_cart_item.quantity,
                availability = CASE WHEN (quantity - v_cart_item.quantity) <= 0 THEN 'Out of Stock' ELSE 'In Stock' END,
                updated_at = NOW()
            WHERE id = v_cart_item.product_id;
        END LOOP;
    END LOOP;

    -- 8. Clear Cart Items atomically
    DELETE FROM public.cart_items WHERE cart_id = v_cart_id;

    -- 9. Build and return structured order response
    SELECT json_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'currency', o.currency,
        'subtotal', o.subtotal,
        'discountTotal', o.discount_total,
        'shippingTotal', o.shipping_total,
        'taxTotal', o.tax_total,
        'grandTotal', o.grand_total,
        'createdAt', o.created_at,
        'isIdempotentReplay', false
    ) INTO v_final_order
    FROM public.orders o
    WHERE o.id = v_order_id;

    RETURN v_final_order;
END;
$$;


-- ============================================================================
-- 10. ZERO-TRUST SUPABASE SECURITY & PERMISSIONS
-- ============================================================================

-- 10.1 Enable Row Level Security across all 8 tables
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;

-- 10.2 Revoke all direct client privileges from PUBLIC, anon, and authenticated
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

-- 10.3 Grant exclusive privileges to the trusted backend service_role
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

-- Grant execution of the atomic order RPC exclusively to service_role
REVOKE EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;
