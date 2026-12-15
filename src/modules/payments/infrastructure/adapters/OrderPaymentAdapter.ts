import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  OrderPaymentPort,
  OrderPaymentDetails,
} from '../../application/ports/OrderPaymentPort.js';
import {
  NotFoundError,
  ForbiddenError,
  DomainError,
} from '../../../../shared/errors/DomainErrors.js';

export const createOrderPaymentAdapter = (supabase: SupabaseClient): OrderPaymentPort => {
  return {
    async getOrderForPayment(orderId: string, userId: string): Promise<OrderPaymentDetails> {
      const { data, error } = await supabase
        .from('orders')
        .select('id, order_number, user_id, grand_total, currency, status, payment_status, payment_method, customer_name, customer_phone')
        .eq('id', orderId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch order for payment: ${error.message}`);
      }

      if (!data) {
        throw new NotFoundError(`Order with ID ${orderId} not found`);
      }

      if (data.user_id !== userId) {
        throw new ForbiddenError('You do not have permission to pay for this order');
      }

      return {
        orderId: data.id,
        orderNumber: data.order_number,
        userId: data.user_id,
        grandTotal: Number(data.grand_total),
        currency: data.currency || 'INR',
        status: data.status,
        paymentStatus: data.payment_status,
        paymentMethod: data.payment_method ?? null,
        customerName: data.customer_name,
        customerPhone: data.customer_phone,
      };
    },

    async confirmOrderPayment(orderId: string, paymentTransactionId: string): Promise<void> {
      const { data: order, error: fetchErr } = await supabase
        .from('orders')
        .select('id, status, payment_status')
        .eq('id', orderId)
        .maybeSingle();

      if (fetchErr) {
        throw new DomainError(`Failed to fetch order for confirmation: ${fetchErr.message}`);
      }
      if (!order) {
        throw new NotFoundError(`Order with ID ${orderId} not found`);
      }

      // Idempotency check: If order is already paid and advanced past pending_payment, no-op
      if (order.payment_status === 'paid' && order.status !== 'pending_payment') {
        return;
      }

      const now = new Date().toISOString();
      // Fulfillment non-regression guard: Only advance to 'placed' if currently 'pending_payment' or recovering from 'payment_failed'
      const shouldAdvanceStatus = order.status === 'pending_payment' || order.status === 'payment_failed';
      const newStatus = shouldAdvanceStatus ? 'placed' : order.status;

      const updatePayload: Record<string, unknown> = {
        payment_status: 'paid',
        updated_at: now,
      };
      if (shouldAdvanceStatus) {
        updatePayload.status = 'placed';
      }

      const { error: orderError } = await supabase
        .from('orders')
        .update(updatePayload)
        .eq('id', orderId);

      if (orderError) {
        throw new DomainError(`Failed to confirm order payment: ${orderError.message}`);
      }

      // Record parent order status history with accurate previous and new status
      const { error: historyError } = await supabase.from('order_status_history').insert({
        order_id: orderId,
        previous_status: order.status,
        new_status: newStatus,
        reason: `Payment received; order placed (${paymentTransactionId})`,
      });

      if (historyError) {
        console.error('Failed to record order status history on payment confirmation:', historyError.message);
      }

      // Advance sub-orders to placed only where status is pending
      if (shouldAdvanceStatus) {
        await supabase
          .from('seller_orders')
          .update({
            status: 'placed',
            updated_at: now,
          })
          .eq('order_id', orderId)
          .eq('status', 'pending');
      }
    },

    async failOrderPayment(orderId: string, reason?: string): Promise<void> {
      const { data: order, error: fetchErr } = await supabase
        .from('orders')
        .select('id, status, payment_status')
        .eq('id', orderId)
        .maybeSingle();

      if (fetchErr || !order) {
        return;
      }

      // Out-of-order race protection: If order is already paid, NEVER mark it failed!
      if (order.payment_status === 'paid') {
        return;
      }

      // Idempotency guard: If atomic RPC already updated order to failed + payment_failed, no-op
      if (order.payment_status === 'failed' && order.status === 'payment_failed') {
        return;
      }

      const now = new Date().toISOString();
      const newStatus = order.status === 'pending_payment' ? 'payment_failed' : order.status;
      const { error } = await supabase
        .from('orders')
        .update({
          payment_status: 'failed',
          status: newStatus,
          updated_at: now,
        })
        .eq('id', orderId);

      if (error) {
        throw new DomainError(`Failed to update order payment failure: ${error.message}`);
      }

      if (order.status === 'pending_payment') {
        await supabase
          .from('seller_orders')
          .update({
            status: 'payment_failed',
            updated_at: now,
          })
          .eq('order_id', orderId)
          .eq('status', 'pending');
      }

      await supabase.from('order_status_history').insert({
        order_id: orderId,
        previous_status: order.status,
        new_status: newStatus,
        reason: reason || 'Payment attempt failed',
      });
    },
  };
};
