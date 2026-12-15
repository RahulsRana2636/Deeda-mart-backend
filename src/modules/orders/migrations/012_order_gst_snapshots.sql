-- ============================================================================
-- DEEDA-MART: PHASE 9 - ORDER GST SNAPSHOTS IN create_order_atomic
-- Migration: 012_order_gst_snapshots.sql
--
-- Features:
--   1. Canonical Indian GST State -> 2-digit State Code resolver in SQL
--   2. Upgrades create_order_atomic (preserving Phase 6 inventory reserve/deduct)
--      with optional buyer GSTIN/business name and Place-of-Supply + item/seller GST snapshots.
--   3. Strict service_role-only EXECUTE permissions.
-- ============================================================================

CREATE OR REPLACE FUNCTION public._resolve_indian_state_code(p_state TEXT)
RETURNS CHAR(2)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_norm TEXT;
BEGIN
    v_norm := LOWER(REGEXP_REPLACE(COALESCE(TRIM(p_state), ''), '[^a-z0-9]+', ' ', 'g'));
    v_norm := TRIM(v_norm);

    RETURN CASE v_norm
        WHEN 'jammu and kashmir' THEN '01'
        WHEN 'jammu kashmir' THEN '01'
        WHEN 'j k' THEN '01'
        WHEN 'himachal pradesh' THEN '02'
        WHEN 'punjab' THEN '03'
        WHEN 'chandigarh' THEN '04'
        WHEN 'uttarakhand' THEN '05'
        WHEN 'uttaranchal' THEN '05'
        WHEN 'haryana' THEN '06'
        WHEN 'delhi' THEN '07'
        WHEN 'new delhi' THEN '07'
        WHEN 'nct of delhi' THEN '07'
        WHEN 'rajasthan' THEN '08'
        WHEN 'uttar pradesh' THEN '09'
        WHEN 'bihar' THEN '10'
        WHEN 'sikkim' THEN '11'
        WHEN 'arunachal pradesh' THEN '12'
        WHEN 'nagaland' THEN '13'
        WHEN 'manipur' THEN '14'
        WHEN 'mizoram' THEN '15'
        WHEN 'tripura' THEN '16'
        WHEN 'meghalaya' THEN '17'
        WHEN 'assam' THEN '18'
        WHEN 'west bengal' THEN '19'
        WHEN 'jharkhand' THEN '20'
        WHEN 'odisha' THEN '21'
        WHEN 'orissa' THEN '21'
        WHEN 'chhattisgarh' THEN '22'
        WHEN 'madhya pradesh' THEN '23'
        WHEN 'gujarat' THEN '24'
        WHEN 'dadra and nagar haveli and daman and diu' THEN '26'
        WHEN 'daman and diu' THEN '26'
        WHEN 'dadra and nagar haveli' THEN '26'
        WHEN 'maharashtra' THEN '27'
        WHEN 'karnataka' THEN '29'
        WHEN 'goa' THEN '30'
        WHEN 'lakshadweep' THEN '31'
        WHEN 'kerala' THEN '32'
        WHEN 'tamil nadu' THEN '33'
        WHEN 'puducherry' THEN '34'
        WHEN 'pondicherry' THEN '34'
        WHEN 'andaman and nicobar islands' THEN '35'
        WHEN 'andaman and nicobar' THEN '35'
        WHEN 'telangana' THEN '36'
        WHEN 'andhra pradesh' THEN '37'
        WHEN 'ladakh' THEN '38'
        ELSE NULL
    END;
END;
$$;

DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER);
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_order_atomic(
    p_user_id UUID,
    p_shipping_address_id UUID,
    p_idempotency_key TEXT,
    p_idempotency_hash TEXT,
    p_notes TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT 'cod',
    p_reservation_ttl_seconds INTEGER DEFAULT 900,
    p_buyer_gstin TEXT DEFAULT NULL,
    p_buyer_business_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_existing_order JSONB;
    v_existing_hash TEXT;
    v_order_id UUID;
    v_order_number TEXT;
    v_cart_id UUID;
    v_cart_item RECORD;
    v_product RECORD;
    v_shop_active BOOLEAN;
    v_address RECORD;
    v_address_snapshot JSONB;
    v_customer_name TEXT;
    v_customer_phone TEXT;

    v_buyer_gstin TEXT;
    v_buyer_business_name TEXT;
    v_pos_state TEXT;
    v_pos_code CHAR(2);

    v_payment_method TEXT;
    v_initial_order_status TEXT;
    v_initial_seller_status TEXT;
    v_order_history_reason TEXT;
    v_seller_history_reason TEXT;
    v_reservation_ttl INTEGER;
    v_expires_at TIMESTAMPTZ;

    v_subtotal BIGINT := 0;
    v_discount_total BIGINT := 0;
    v_shipping_total BIGINT := 50;
    v_tax_total BIGINT := 0;
    v_grand_total BIGINT := 0;

    v_seller_shop RECORD;
    v_seller_order_id UUID;
    v_seller_order_number TEXT;
    v_seller_counter INTEGER := 0;
    v_seller_subtotal BIGINT;
    v_seller_discount BIGINT;
    v_seller_shipping BIGINT;
    v_seller_tax_total BIGINT;
    v_seller_total BIGINT;
    v_seller_taxable_sum NUMERIC(14,2);
    v_seller_cgst_sum NUMERIC(14,2);
    v_seller_sgst_sum NUMERIC(14,2);
    v_seller_igst_sum NUMERIC(14,2);
    v_seller_state_code CHAR(2);
    v_seller_reg_type TEXT;
    v_is_inter_state BOOLEAN;
    v_is_first_seller BOOLEAN := TRUE;

    v_item_line_total BIGINT;
    v_item_discount BIGINT;
    v_item_unit_price BIGINT;
    v_item_net_amount NUMERIC(14,2);
    v_item_gst_rate NUMERIC(5,2);
    v_item_taxable NUMERIC(14,2);
    v_item_gst_total NUMERIC(14,2);
    v_item_cgst NUMERIC(14,2);
    v_item_sgst NUMERIC(14,2);
    v_item_igst NUMERIC(14,2);
    v_item_added_tax BIGINT;

    v_qty_before INTEGER;
    v_res_before INTEGER;
    v_qty_after INTEGER;
    v_res_after INTEGER;
    v_final_order JSONB;
BEGIN
    SET LOCAL lock_timeout = '5s';

    v_payment_method := LOWER(TRIM(COALESCE(NULLIF(p_payment_method, ''), 'cod')));
    IF v_payment_method NOT IN ('cod', 'upi', 'card', 'netbanking', 'wallet', 'emi') THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Unsupported payment method %.', v_payment_method;
    END IF;

    v_buyer_gstin := NULLIF(UPPER(TRIM(COALESCE(p_buyer_gstin, ''))), '');
    IF v_buyer_gstin IS NOT NULL AND v_buyer_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$' THEN
        RAISE EXCEPTION 'INVALID_BUYER_GSTIN: Buyer GSTIN % is not a valid 15-character GSTIN.', v_buyer_gstin;
    END IF;
    v_buyer_business_name := NULLIF(TRIM(COALESCE(p_buyer_business_name, '')), '');

    v_reservation_ttl := GREATEST(60, COALESCE(p_reservation_ttl_seconds, 900));
    v_expires_at := NOW() + make_interval(secs => v_reservation_ttl);

    IF v_payment_method = 'cod' THEN
        v_initial_order_status := 'placed';
        v_initial_seller_status := 'placed';
        v_order_history_reason := 'Cash on Delivery order placed by customer';
        v_seller_history_reason := 'Cash on Delivery seller order placed upon checkout';
    ELSE
        v_initial_order_status := 'pending_payment';
        v_initial_seller_status := 'pending';
        v_order_history_reason := 'Checkout initiated; stock reserved awaiting online payment confirmation';
        v_seller_history_reason := 'Seller order initialized; stock reserved awaiting online payment';
    END IF;

    -- 1. Idempotency Check
    SELECT json_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'paymentMethod', o.payment_method,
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

    -- 2. Validate Shipping Address & Place of Supply
    SELECT a.* INTO v_address
    FROM public.addresses a
    WHERE a.id = p_shipping_address_id;

    IF v_address.id IS NULL THEN
        RAISE EXCEPTION 'INVALID_ADDRESS: Shipping address does not exist.';
    END IF;

    IF v_address.user_id <> p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Shipping address does not belong to this user.';
    END IF;

    v_pos_state := v_address.state;
    v_pos_code := public._resolve_indian_state_code(v_address.state);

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

    -- 4. Lock and Validate Products in deterministic product_id order
    FOR v_cart_item IN
        SELECT ci.product_id, ci.quantity
        FROM public.cart_items ci
        WHERE ci.cart_id = v_cart_id
        ORDER BY ci.product_id ASC
    LOOP
        SELECT p.* INTO v_product
        FROM public.products p
        WHERE p.id = v_cart_item.product_id
        FOR UPDATE;

        IF v_product.id IS NULL OR v_product.is_deleted = TRUE THEN
            RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % does not exist or has been removed.', v_cart_item.product_id;
        END IF;

        IF v_product.shop_id IS NULL THEN
            RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: Product % is not assigned to any shop.', v_product.name;
        END IF;

        SELECT COALESCE(s.is_active, TRUE) INTO v_shop_active
        FROM public.shops s
        WHERE s.id = v_product.shop_id;

        IF v_shop_active = FALSE THEN
            RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: Shop for product % is currently inactive.', v_product.name;
        END IF;

        IF COALESCE(v_product.track_inventory, TRUE) = TRUE THEN
            IF v_product.availability <> 'In Stock' OR v_product.available_quantity < v_cart_item.quantity THEN
                RAISE EXCEPTION 'INSUFFICIENT_STOCK: Product % has insufficient available stock. Available: %, Requested: %',
                    v_product.name, COALESCE(v_product.available_quantity, 0), v_cart_item.quantity;
            END IF;
        END IF;

        v_item_unit_price := ROUND(v_product.price)::BIGINT;
        IF v_product.discount_price IS NOT NULL AND v_product.discount_price > 0 AND v_product.discount_price < v_product.price THEN
            v_item_discount := (ROUND(v_product.price - v_product.discount_price)::BIGINT) * v_cart_item.quantity;
        ELSE
            v_item_discount := 0;
        END IF;

        v_subtotal := v_subtotal + (v_item_unit_price * v_cart_item.quantity);
        v_discount_total := v_discount_total + v_item_discount;
    END LOOP;

    v_grand_total := v_subtotal - v_discount_total + v_shipping_total + v_tax_total;
    v_order_number := 'ORD-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 8));

    -- 5. Insert Parent Order
    INSERT INTO public.orders (
        order_number, user_id, status, payment_status, payment_method, currency,
        subtotal, discount_total, shipping_total, tax_total, grand_total,
        shipping_address_id, shipping_address_snapshot, customer_name, customer_phone,
        buyer_gstin, buyer_business_name, place_of_supply_state, place_of_supply_code,
        notes, idempotency_key, idempotency_hash
    ) VALUES (
        v_order_number, p_user_id, v_initial_order_status, 'unpaid', v_payment_method, 'INR',
        v_subtotal, v_discount_total, v_shipping_total, v_tax_total, v_grand_total,
        v_address.id, v_address_snapshot, v_customer_name, v_customer_phone,
        v_buyer_gstin, v_buyer_business_name, v_pos_state, v_pos_code,
        p_notes, p_idempotency_key, p_idempotency_hash
    ) RETURNING id INTO v_order_id;

    -- 6. Insert Parent Order Status History
    INSERT INTO public.order_status_history (
        order_id, previous_status, new_status, changed_by, reason
    ) VALUES (
        v_order_id, NULL, v_initial_order_status, p_user_id, v_order_history_reason
    );

    -- 7. Create Seller Sub-Orders, Order Items (with GST Snapshots) & Apply Inventory Reserve/Deduct
    FOR v_seller_shop IN
        SELECT DISTINCT
            p.shop_id,
            s.name AS shop_name,
            s.legal_name,
            s.gstin,
            s.gst_registration_type,
            s.pan,
            s.state,
            s.state_code,
            s.registered_address,
            s.location,
            s.owner_id AS seller_id
        FROM public.cart_items ci
        JOIN public.products p ON p.id = ci.product_id
        JOIN public.shops s ON s.id = p.shop_id
        WHERE ci.cart_id = v_cart_id
        ORDER BY p.shop_id ASC
    LOOP
        v_seller_subtotal := 0;
        v_seller_discount := 0;
        v_seller_tax_total := 0;
        v_seller_taxable_sum := 0;
        v_seller_cgst_sum := 0;
        v_seller_sgst_sum := 0;
        v_seller_igst_sum := 0;

        v_seller_reg_type := COALESCE(v_seller_shop.gst_registration_type, 'unregistered');
        v_seller_state_code := COALESCE(
            v_seller_shop.state_code,
            CASE WHEN v_seller_shop.gstin IS NOT NULL THEN SUBSTRING(UPPER(TRIM(v_seller_shop.gstin)) FROM 1 FOR 2) ELSE NULL END,
            public._resolve_indian_state_code(COALESCE(v_seller_shop.state, v_seller_shop.location))
        );
        v_is_inter_state := (
            v_seller_state_code IS NOT NULL
            AND v_pos_code IS NOT NULL
            AND v_seller_state_code <> v_pos_code
        );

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

        IF v_is_first_seller THEN
            v_seller_shipping := v_shipping_total;
            v_is_first_seller := FALSE;
        ELSE
            v_seller_shipping := 0;
        END IF;

        v_seller_total := v_seller_subtotal - v_seller_discount + v_seller_shipping;

        v_seller_counter := v_seller_counter + 1;
        v_seller_order_number := v_order_number || '-S' || CASE
            WHEN v_seller_counter < 10 THEN '0' || v_seller_counter::TEXT
            ELSE v_seller_counter::TEXT
        END;

        INSERT INTO public.seller_orders (
            seller_order_number, order_id, shop_id, seller_id, shop_name_snapshot,
            seller_legal_name_snapshot, seller_gstin_snapshot, seller_pan_snapshot,
            seller_state_snapshot, seller_state_code_snapshot, seller_address_snapshot,
            seller_registration_type_snapshot,
            status, currency, subtotal, discount_total, shipping_total, tax_total, total_amount
        ) VALUES (
            v_seller_order_number, v_order_id, v_seller_shop.shop_id, v_seller_shop.seller_id,
            v_seller_shop.shop_name,
            COALESCE(NULLIF(TRIM(v_seller_shop.legal_name), ''), v_seller_shop.shop_name),
            v_seller_shop.gstin, v_seller_shop.pan,
            COALESCE(v_seller_shop.state, v_seller_shop.location), v_seller_state_code,
            COALESCE(v_seller_shop.registered_address, v_seller_shop.location),
            v_seller_reg_type,
            v_initial_seller_status, 'INR',
            v_seller_subtotal, v_seller_discount, v_seller_shipping, 0, v_seller_total
        ) RETURNING id INTO v_seller_order_id;

        INSERT INTO public.order_status_history (
            seller_order_id, previous_status, new_status, changed_by, reason
        ) VALUES (
            v_seller_order_id, NULL, v_initial_seller_status, p_user_id, v_seller_history_reason
        );

        FOR v_cart_item IN
            SELECT
                ci.product_id, ci.quantity, p.name, p.sku, p.image_url, p.price, p.discount_price,
                p.color, p.size, p.quantity AS current_qty, p.reserved_quantity AS current_res,
                p.track_inventory, p.hsn_code, p.gst_rate, p.tax_category, p.is_tax_inclusive
            FROM public.cart_items ci
            JOIN public.products p ON p.id = ci.product_id
            WHERE ci.cart_id = v_cart_id AND p.shop_id = v_seller_shop.shop_id
            ORDER BY ci.product_id ASC
        LOOP
            v_item_unit_price := ROUND(v_cart_item.price)::BIGINT;
            IF v_cart_item.discount_price IS NOT NULL AND v_cart_item.discount_price > 0 AND v_cart_item.discount_price < v_cart_item.price THEN
                v_item_discount := (ROUND(v_cart_item.price - v_cart_item.discount_price)::BIGINT) * v_cart_item.quantity;
            ELSE
                v_item_discount := 0;
            END IF;

            v_item_net_amount := ((v_item_unit_price * v_cart_item.quantity) - v_item_discount)::NUMERIC(14,2);
            v_item_gst_rate := CASE
                WHEN v_seller_reg_type = 'regular' AND COALESCE(v_cart_item.tax_category, 'taxable') = 'taxable'
                THEN COALESCE(v_cart_item.gst_rate, 0)
                ELSE 0
            END;

            IF v_item_gst_rate > 0 THEN
                v_item_taxable := ROUND(v_item_net_amount / (1 + (v_item_gst_rate / 100.0)), 2);
                v_item_gst_total := ROUND(v_item_net_amount - v_item_taxable, 2);
                IF v_is_inter_state THEN
                    v_item_igst := v_item_gst_total;
                    v_item_cgst := 0;
                    v_item_sgst := 0;
                ELSE
                    v_item_cgst := ROUND(v_item_gst_total / 2.0, 2);
                    v_item_sgst := ROUND(v_item_gst_total - v_item_cgst, 2);
                    v_item_igst := 0;
                END IF;
            ELSE
                v_item_taxable := v_item_net_amount;
                v_item_cgst := 0;
                v_item_sgst := 0;
                v_item_igst := 0;
            END IF;

            v_item_added_tax := 0; -- Tax-inclusive MRP: GST is decomposed inside line_total
            v_item_line_total := (v_item_unit_price * v_cart_item.quantity) - v_item_discount + v_item_added_tax;

            v_seller_taxable_sum := v_seller_taxable_sum + v_item_taxable;
            v_seller_cgst_sum := v_seller_cgst_sum + v_item_cgst;
            v_seller_sgst_sum := v_seller_sgst_sum + v_item_sgst;
            v_seller_igst_sum := v_seller_igst_sum + v_item_igst;

            INSERT INTO public.order_items (
                seller_order_id, product_id, product_name, product_sku, product_image_url,
                selected_variant, unit_price, quantity, discount_amount, tax_amount, line_total, currency,
                hsn_code_snapshot, gst_rate_snapshot, tax_category_snapshot, is_tax_inclusive_snapshot,
                taxable_amount, cgst_amount, sgst_amount, igst_amount
            ) VALUES (
                v_seller_order_id, v_cart_item.product_id, v_cart_item.name, v_cart_item.sku, v_cart_item.image_url,
                jsonb_build_object('color', v_cart_item.color, 'size', v_cart_item.size),
                v_item_unit_price, v_cart_item.quantity, v_item_discount, v_item_added_tax, v_item_line_total, 'INR',
                v_cart_item.hsn_code, v_item_gst_rate, COALESCE(v_cart_item.tax_category, 'taxable'),
                COALESCE(v_cart_item.is_tax_inclusive, TRUE),
                v_item_taxable, v_item_cgst, v_item_sgst, v_item_igst
            );

            IF COALESCE(v_cart_item.track_inventory, TRUE) = TRUE THEN
                v_qty_before := v_cart_item.current_qty;
                v_res_before := v_cart_item.current_res;

                IF v_payment_method = 'cod' THEN
                    v_qty_after := v_qty_before - v_cart_item.quantity;
                    v_res_after := v_res_before;

                    UPDATE public.products
                    SET quantity = v_qty_after,
                        updated_at = NOW()
                    WHERE id = v_cart_item.product_id;

                    PERFORM public._append_inventory_movement(
                        v_cart_item.product_id,
                        v_seller_shop.shop_id,
                        'deduct',
                        'cod_order_placed',
                        -v_cart_item.quantity,
                        0,
                        v_qty_before,
                        v_qty_after,
                        v_res_before,
                        v_res_after,
                        'order',
                        v_order_id::TEXT,
                        p_user_id,
                        'user',
                        'order:' || v_order_id::TEXT || ':deduct:' || v_cart_item.product_id::TEXT,
                        'COD order placed: immediate stock deduction',
                        jsonb_build_object('orderNumber', v_order_number, 'sellerOrderId', v_seller_order_id)
                    );
                ELSE
                    v_qty_after := v_qty_before;
                    v_res_after := v_res_before + v_cart_item.quantity;

                    UPDATE public.products
                    SET reserved_quantity = v_res_after,
                        updated_at = NOW()
                    WHERE id = v_cart_item.product_id;

                    INSERT INTO public.inventory_reservations (
                        order_id, seller_order_id, product_id, shop_id, quantity, status, expires_at
                    ) VALUES (
                        v_order_id, v_seller_order_id, v_cart_item.product_id, v_seller_shop.shop_id,
                        v_cart_item.quantity, 'active', v_expires_at
                    )
                    ON CONFLICT (order_id, product_id) DO NOTHING;

                    PERFORM public._append_inventory_movement(
                        v_cart_item.product_id,
                        v_seller_shop.shop_id,
                        'reserve',
                        'online_checkout_initiated',
                        0,
                        v_cart_item.quantity,
                        v_qty_before,
                        v_qty_after,
                        v_res_before,
                        v_res_after,
                        'order',
                        v_order_id::TEXT,
                        p_user_id,
                        'user',
                        'order:' || v_order_id::TEXT || ':reserve:' || v_cart_item.product_id::TEXT,
                        'Online order initiated: stock reserved until ' || v_expires_at::TEXT,
                        jsonb_build_object('orderNumber', v_order_number, 'sellerOrderId', v_seller_order_id, 'expiresAt', v_expires_at)
                    );
                END IF;
            END IF;
        END LOOP;

        UPDATE public.seller_orders
        SET taxable_amount = v_seller_taxable_sum,
            cgst_amount = v_seller_cgst_sum,
            sgst_amount = v_seller_sgst_sum,
            igst_amount = v_seller_igst_sum
        WHERE id = v_seller_order_id;
    END LOOP;

    -- 8. Clear Cart Items atomically
    DELETE FROM public.cart_items WHERE cart_id = v_cart_id;

    -- 9. Return structured order response
    SELECT json_build_object(
        'orderId', o.id,
        'orderNumber', o.order_number,
        'status', o.status,
        'paymentStatus', o.payment_status,
        'paymentMethod', o.payment_method,
        'currency', o.currency,
        'subtotal', o.subtotal,
        'discountTotal', o.discount_total,
        'shippingTotal', o.shipping_total,
        'taxTotal', o.tax_total,
        'grandTotal', o.grand_total,
        'placeOfSupplyState', o.place_of_supply_state,
        'placeOfSupplyCode', o.place_of_supply_code,
        'buyerGstin', o.buyer_gstin,
        'createdAt', o.created_at,
        'isIdempotentReplay', false
    ) INTO v_final_order
    FROM public.orders o
    WHERE o.id = v_order_id;

    RETURN v_final_order;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT) TO service_role;
