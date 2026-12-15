import type {
  OrderDTO,
  SellerOrderDTO,
  OrderItemDTO,
  OrderStatusHistoryDTO,
  ShopPublicSummaryDTO,
  OrderPaymentDetailsDTO,
} from '../../application/dto/OrderDTO.js';

const DEFAULT_DELIVERY_DAYS = 5;

function computeFallbackExpectedDelivery(createdAt?: string | null): string | null {
  if (!createdAt) return null;
  const parsed = Date.parse(createdAt);
  if (isNaN(parsed)) return null;
  return new Date(parsed + DEFAULT_DELIVERY_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export const OrderMapper = {
  toDTO(data: any): OrderDTO {
    if (!data) {
      throw new Error('Cannot map null or undefined order data');
    }

    const rawPayment = Array.isArray(data.payment)
      ? data.payment[0]
      : data.payment || data.paymentDetails || null;

    const paymentDetails: OrderPaymentDetailsDTO | null = rawPayment
      ? {
        gateway: rawPayment.gateway || 'razorpay',
        gatewayOrderId: rawPayment.gatewayOrderId ?? rawPayment.gateway_order_id ?? null,
        gatewayPaymentId: rawPayment.gatewayPaymentId ?? rawPayment.gateway_payment_id ?? null,
        refundId:
          rawPayment.refundId ??
          rawPayment.metadata?.auto_refund_id ??
          null,
        paidAt: rawPayment.paidAt ?? rawPayment.paid_at ?? null,
        failureReason: rawPayment.failureReason ?? rawPayment.failure_reason ?? null,
      }
      : null;

    return {
      orderId: data.orderId || data.id,
      orderNumber: data.orderNumber || data.order_number,
      status: data.status,
      paymentStatus: data.paymentStatus || data.payment_status || 'unpaid',
      paymentMethod: data.paymentMethod ?? data.payment_method ?? null,
      ...(paymentDetails ? { paymentDetails } : {}),
      currency: data.currency || 'INR',
      subtotal: Number(data.subtotal || 0),
      productDiscountTotal: Number(
        data.productDiscountTotal ??
          data.product_discount_total ??
          Math.max(
            0,
            Number(data.discountTotal ?? data.discount_total ?? 0) -
              Number(data.promotionDiscountTotal ?? data.promotion_discount_total ?? 0) -
              Number(data.couponDiscountTotal ?? data.coupon_discount_total ?? 0) -
              Number(data.loyaltyDiscountTotal ?? data.loyalty_discount_total ?? 0),
          ),
      ),
      promotionDiscountTotal: Number(data.promotionDiscountTotal ?? data.promotion_discount_total ?? 0),
      couponDiscountTotal: Number(data.couponDiscountTotal ?? data.coupon_discount_total ?? 0),
      loyaltyDiscountTotal: Number(data.loyaltyDiscountTotal ?? data.loyalty_discount_total ?? 0),
      loyaltyPointsRedeemed: Number(data.loyaltyPointsRedeemed ?? data.loyalty_points_redeemed ?? 0),
      loyaltyPointsEarned: Number(data.loyaltyPointsEarned ?? data.loyalty_points_earned ?? 0),
      discountTotal: Number(data.discountTotal ?? data.discount_total ?? 0),
      ...(data.couponCodeSnapshot !== undefined || data.coupon_code_snapshot !== undefined
        ? { couponCodeSnapshot: data.couponCodeSnapshot ?? data.coupon_code_snapshot ?? null }
        : {}),
      ...(data.couponSnapshot !== undefined || data.coupon_snapshot !== undefined
        ? { couponSnapshot: data.couponSnapshot ?? data.coupon_snapshot ?? null }
        : {}),
      ...(data.promotionSnapshot !== undefined || data.promotion_snapshot !== undefined
        ? { promotionSnapshot: data.promotionSnapshot ?? data.promotion_snapshot ?? null }
        : {}),
      ...(data.loyaltySnapshot !== undefined || data.loyalty_snapshot !== undefined
        ? { loyaltySnapshot: data.loyaltySnapshot ?? data.loyalty_snapshot ?? null }
        : {}),
      shippingTotal: Number(data.shippingTotal ?? data.shipping_total ?? 0),
      taxTotal: Number(data.taxTotal ?? data.tax_total ?? 0),
      grandTotal: Number(data.grandTotal ?? data.grand_total ?? 0),
      ...(data.buyerGstin !== undefined || data.buyer_gstin !== undefined
        ? { buyerGstin: data.buyerGstin ?? data.buyer_gstin ?? null }
        : {}),
      ...(data.buyerBusinessName !== undefined || data.buyer_business_name !== undefined
        ? { buyerBusinessName: data.buyerBusinessName ?? data.buyer_business_name ?? null }
        : {}),
      ...(data.placeOfSupplyState !== undefined || data.place_of_supply_state !== undefined
        ? { placeOfSupplyState: data.placeOfSupplyState ?? data.place_of_supply_state ?? null }
        : {}),
      ...(data.placeOfSupplyCode !== undefined || data.place_of_supply_code !== undefined
        ? { placeOfSupplyCode: data.placeOfSupplyCode ?? data.place_of_supply_code ?? null }
        : {}),
      customerName: data.customerName || data.customer_name,
      customerPhone: data.customerPhone || data.customer_phone,
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      shippingAddressSnapshot: data.shippingAddressSnapshot || data.shipping_address_snapshot,
      sellerOrders: Array.isArray(data.sellerOrders || data.seller_orders)
        ? (data.sellerOrders || data.seller_orders).map((so: any): SellerOrderDTO => OrderMapper.toSellerOrderDTO(so))
        : undefined,
      createdAt: data.createdAt || data.created_at,
      isIdempotentReplay: Boolean(data.isIdempotentReplay),
    };
  },

  toSellerOrderDTO(so: any): SellerOrderDTO {
    if (!so) {
      throw new Error('Cannot map null or undefined seller order data');
    }

    const parent = Array.isArray(so.parentOrder)
      ? so.parentOrder[0]
      : so.parentOrder || so.order || null;

    const isTerminalClosed = so.status === 'cancelled' || so.status === 'rejected';
    const rawAddress = so.shippingAddressSnapshot || parent?.shipping_address_snapshot;
    let scopedAddress = rawAddress;

    if (rawAddress && isTerminalClosed) {
      scopedAddress = {
        ...rawAddress,
        phone: '',
        houseBuilding: 'Redacted',
        street: null,
        landmark: null,
        locality: null,
        village: null,
      };
    }

    const rawCustomerName = so.customerName || parent?.customer_name;
    const rawCustomerPhone = so.customerPhone !== undefined ? so.customerPhone : parent?.customer_phone;
    const rawShop = Array.isArray(so.shop) ? so.shop[0] : so.shop || so.shopDetails || null;
    const shopDetails: ShopPublicSummaryDTO | null = rawShop
      ? {
        id: rawShop.id,
        name: rawShop.name,
        location: rawShop.location ?? null,
        category: rawShop.category ?? null,
        bannerUrl: rawShop.bannerUrl ?? rawShop.banner_url ?? null,
      }
      : null;

    const createdAtValue = so.createdAt || so.created_at;
    const expectedDeliveryAt =
      so.expectedDeliveryAt ??
      so.expected_delivery_at ??
      computeFallbackExpectedDelivery(createdAtValue);

    return {
      id: so.id,
      orderId: so.orderId || so.order_id || parent?.id,
      sellerOrderNumber: so.sellerOrderNumber || so.seller_order_number,
      parentOrderNumber: so.parentOrderNumber || parent?.order_number,
      shopId: so.shopId || so.shop_id,
      sellerId: so.sellerId || so.seller_id,
      shopNameSnapshot: so.shopNameSnapshot || so.shop_name_snapshot,
      ...(shopDetails ? { shopDetails } : {}),
      status: so.status,
      rejectionReason: so.rejectionReason ?? so.rejection_reason ?? null,
      parentOrderStatus: so.parentOrderStatus ?? parent?.status,
      paymentStatus: so.paymentStatus ?? parent?.payment_status,
      paymentMethod: so.paymentMethod ?? parent?.payment_method ?? null,
      currency: so.currency || 'INR',
      subtotal: Number(so.subtotal || 0),
      productDiscountTotal: Number(
        so.productDiscountTotal ??
          so.product_discount_total ??
          Math.max(
            0,
            Number(so.discountTotal ?? so.discount_total ?? 0) -
              Number(so.promotionDiscountTotal ?? so.promotion_discount_total ?? 0) -
              Number(so.couponDiscountTotal ?? so.coupon_discount_total ?? 0) -
              Number(so.loyaltyDiscountTotal ?? so.loyalty_discount_total ?? 0),
          ),
      ),
      promotionDiscountTotal: Number(so.promotionDiscountTotal ?? so.promotion_discount_total ?? 0),
      couponDiscountTotal: Number(so.couponDiscountTotal ?? so.coupon_discount_total ?? 0),
      loyaltyDiscountTotal: Number(so.loyaltyDiscountTotal ?? so.loyalty_discount_total ?? 0),
      discountTotal: Number(so.discountTotal ?? so.discount_total ?? 0),
      platformCouponSubsidy: Number(so.platformCouponSubsidy ?? so.platform_coupon_subsidy ?? 0),
      sellerCouponDiscount: Number(so.sellerCouponDiscount ?? so.seller_coupon_discount ?? 0),
      platformPromoSubsidy: Number(so.platformPromoSubsidy ?? so.platform_promo_subsidy ?? 0),
      sellerPromoDiscount: Number(so.sellerPromoDiscount ?? so.seller_promo_discount ?? 0),
      platformLoyaltySubsidy: Number(so.platformLoyaltySubsidy ?? so.platform_loyalty_subsidy ?? 0),
      ...(so.couponSnapshot !== undefined || so.coupon_snapshot !== undefined
        ? { couponSnapshot: so.couponSnapshot ?? so.coupon_snapshot ?? null }
        : {}),
      ...(so.promotionSnapshot !== undefined || so.promotion_snapshot !== undefined
        ? { promotionSnapshot: so.promotionSnapshot ?? so.promotion_snapshot ?? null }
        : {}),
      ...(so.loyaltySnapshot !== undefined || so.loyalty_snapshot !== undefined
        ? { loyaltySnapshot: so.loyaltySnapshot ?? so.loyalty_snapshot ?? null }
        : {}),
      shippingTotal: Number(so.shippingTotal ?? so.shipping_total ?? 0),
      taxTotal: Number(so.taxTotal ?? so.tax_total ?? 0),
      taxableAmount: Number(so.taxableAmount ?? so.taxable_amount ?? 0),
      cgstAmount: Number(so.cgstAmount ?? so.cgst_amount ?? 0),
      sgstAmount: Number(so.sgstAmount ?? so.sgst_amount ?? 0),
      igstAmount: Number(so.igstAmount ?? so.igst_amount ?? 0),
      sellerGstinSnapshot: so.sellerGstinSnapshot ?? so.seller_gstin_snapshot ?? null,
      sellerRegistrationTypeSnapshot:
        so.sellerRegistrationTypeSnapshot ?? so.seller_registration_type_snapshot ?? null,
      totalAmount: Number(so.totalAmount ?? so.total_amount ?? 0),
      ...(rawCustomerName !== undefined ? { customerName: rawCustomerName } : {}),
      ...(rawCustomerPhone !== undefined
        ? { customerPhone: isTerminalClosed ? null : rawCustomerPhone }
        : {}),
      ...(scopedAddress !== undefined ? { shippingAddressSnapshot: scopedAddress } : {}),
      ...(parent?.notes !== undefined || so.orderNotes !== undefined
        ? { orderNotes: so.orderNotes ?? parent?.notes ?? null }
        : {}),
      acceptedAt: so.acceptedAt ?? so.accepted_at ?? null,
      packedAt: so.packedAt ?? so.packed_at ?? null,
      readyForPickupAt: so.readyForPickupAt ?? so.ready_for_pickup_at ?? null,
      shippedAt: so.shippedAt ?? so.shipped_at ?? null,
      deliveredAt: so.deliveredAt ?? so.delivered_at ?? null,
      expectedDeliveryAt,
      returnedAt: so.returnedAt ?? so.returned_at ?? null,
      rejectedAt: so.rejectedAt ?? so.rejected_at ?? null,
      ...(Array.isArray(so.shipments)
        ? {
          shipments: so.shipments.map((s: any) => ({
            id: s.id,
            shipmentNumber: s.shipmentNumber || s.shipment_number,
            courierCode: s.courierCode || s.courier_code,
            courierName: s.courierName || s.courier_name,
            serviceType: s.serviceType || s.service_type || 'surface',
            trackingNumber: s.trackingNumber || s.tracking_number,
            trackingUrl: s.trackingUrl || s.tracking_url,
            labelUrl: s.labelUrl ?? s.label_url ?? `/api/shipments/${s.id}/label`,
            status: s.status,
            estimatedDeliveryAt: s.estimatedDeliveryAt || s.estimated_delivery_at,
            pickupScheduledAt: s.pickupScheduledAt ?? s.pickup_scheduled_at ?? null,
            pickupSlot: s.pickupSlot ?? s.pickup_slot ?? null,
            pickupToken: s.pickupToken ?? s.pickup_token ?? null,
            pickedUpAt: s.pickedUpAt ?? s.picked_up_at ?? null,
            deliveredAt: s.deliveredAt ?? s.delivered_at ?? null,
            deliveryAttempts: Number(s.deliveryAttempts ?? s.delivery_attempts ?? 0),
            maxDeliveryAttempts: Number(s.maxDeliveryAttempts ?? s.max_delivery_attempts ?? 3),
            lastFailureReason: s.lastFailureReason ?? s.last_failure_reason ?? null,
            nextRetryAt: s.nextRetryAt ?? s.next_retry_at ?? null,
            podImageUrl: s.podImageUrl ?? s.pod_image_url ?? null,
            podReceiverName: s.podReceiverName ?? s.pod_receiver_name ?? null,
            currentLocation: s.currentLocation ?? s.current_location ?? null,
            ...(Array.isArray(s.items || s.shipment_items)
              ? {
                items: (s.items || s.shipment_items).map((si: any) => ({
                  id: si.id,
                  orderItemId: si.orderItemId || si.order_item_id,
                  productName: si.productName || si.product_name,
                  quantity: Number(si.quantity || 0),
                })),
              }
              : {}),
          })),
        }
        : {}),
      items: Array.isArray(so.items || so.order_items)
        ? (so.items || so.order_items).map((item: any): OrderItemDTO => ({
          id: item.id,
          productId: item.productId || item.product_id,
          productName: item.productName || item.product_name,
          productSku: item.productSku ?? item.product_sku ?? null,
          productImageUrl: item.productImageUrl || item.product_image_url,
          selectedVariant: item.selectedVariant || item.selected_variant || {},
          unitPrice: Number(item.unitPrice ?? item.unit_price ?? 0),
          quantity: Number(item.quantity || 0),
          productDiscountAmount: Number(
            item.productDiscountAmount ??
              item.product_discount_amount ??
              Math.max(
                0,
                Number(item.discountAmount ?? item.discount_amount ?? 0) -
                  Number(item.promotionDiscountAmount ?? item.promotion_discount_amount ?? 0) -
                  Number(item.couponDiscountAmount ?? item.coupon_discount_amount ?? 0) -
                  Number(item.loyaltyDiscountAmount ?? item.loyalty_discount_amount ?? 0),
              ),
          ),
          promotionDiscountAmount: Number(
            item.promotionDiscountAmount ?? item.promotion_discount_amount ?? 0,
          ),
          couponDiscountAmount: Number(item.couponDiscountAmount ?? item.coupon_discount_amount ?? 0),
          loyaltyDiscountAmount: Number(
            item.loyaltyDiscountAmount ?? item.loyalty_discount_amount ?? 0,
          ),
          discountAmount: Number(item.discountAmount ?? item.discount_amount ?? 0),
          ...(item.promotionBreakdownSnapshot !== undefined ||
          item.promotion_breakdown_snapshot !== undefined
            ? {
                promotionBreakdownSnapshot:
                  item.promotionBreakdownSnapshot ?? item.promotion_breakdown_snapshot ?? null,
              }
            : {}),
          taxAmount: Number(item.taxAmount ?? item.tax_amount ?? 0),
          taxableAmount: Number(item.taxableAmount ?? item.taxable_amount ?? 0),
          cgstAmount: Number(item.cgstAmount ?? item.cgst_amount ?? 0),
          sgstAmount: Number(item.sgstAmount ?? item.sgst_amount ?? 0),
          igstAmount: Number(item.igstAmount ?? item.igst_amount ?? 0),
          hsnCode: item.hsnCodeSnapshot ?? item.hsn_code_snapshot ?? null,
          gstRate: Number(item.gstRateSnapshot ?? item.gst_rate_snapshot ?? 0),
          lineTotal: Number(item.lineTotal ?? item.line_total ?? 0),
          refundedQuantity: Number(item.refundedQuantity ?? item.refunded_quantity ?? 0),
          restockedQuantity: Number(item.restockedQuantity ?? item.restocked_quantity ?? 0),
          returnedQuantity: Number(item.returnedQuantity ?? item.returned_quantity ?? 0),
          replacedQuantity: Number(item.replacedQuantity ?? item.replaced_quantity ?? 0),
          ...(item.productWeightKg !== undefined ? { productWeightKg: item.productWeightKg } : {}),
          ...(item.productLengthCm !== undefined ? { productLengthCm: item.productLengthCm } : {}),
          ...(item.productWidthCm !== undefined ? { productWidthCm: item.productWidthCm } : {}),
          ...(item.productHeightCm !== undefined ? { productHeightCm: item.productHeightCm } : {}),
          currency: item.currency || 'INR',
        }))
        : undefined,
      createdAt: createdAtValue,
      updatedAt: so.updatedAt || so.updated_at,
    };
  },

  toHistoryDTO(row: any): OrderStatusHistoryDTO {
    return {
      id: row.id,
      orderId: row.order_id,
      sellerOrderId: row.seller_order_id,
      previousStatus: row.previous_status,
      newStatus: row.new_status,
      changedBy: row.changed_by,
      reason: row.reason,
      createdAt: row.created_at,
    };
  },

  sanitizeForCustomer(order: OrderDTO): OrderDTO {
    if (!order) {
      return order;
    }

    return {
      ...order,
      sellerOrders: order.sellerOrders?.map((so) => {
        const { sellerId: _omit, ...customerSafeSellerOrder } = so;
        return customerSafeSellerOrder;
      }),
    };
  },
};
