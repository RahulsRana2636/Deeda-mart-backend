-- ============================================================================
-- DEEDA-MART: FIX ORDER PRICES TO STORE STANDARD RUPEES (NO EXTRA 00 PAISE)
-- Migration 003: Updates create_order_atomic RPC and migrates existing order rows
-- ============================================================================

-- 1. Redefine create_order_atomic to use standard INR without multiplying by 100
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
    v_shipping_total BIGINT := 50; -- Standard 50 INR (no extra 00)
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

-- Grant permissions for service_role
REVOKE EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

-- 2. Optional Data Migration: Fix existing test orders stored with extra 00 paise
UPDATE public.orders
SET subtotal = ROUND(subtotal / 100),
    discount_total = ROUND(discount_total / 100),
    shipping_total = ROUND(shipping_total / 100),
    tax_total = ROUND(tax_total / 100),
    grand_total = ROUND(grand_total / 100)
WHERE grand_total >= 10000;

UPDATE public.seller_orders
SET subtotal = ROUND(subtotal / 100),
    discount_total = ROUND(discount_total / 100),
    shipping_total = ROUND(shipping_total / 100),
    tax_total = ROUND(tax_total / 100),
    total_amount = ROUND(total_amount / 100)
WHERE total_amount >= 10000;

UPDATE public.order_items
SET unit_price = ROUND(unit_price / 100),
    discount_amount = ROUND(discount_amount / 100),
    tax_amount = ROUND(tax_amount / 100),
    line_total = ROUND(line_total / 100)
WHERE unit_price >= 10000;
