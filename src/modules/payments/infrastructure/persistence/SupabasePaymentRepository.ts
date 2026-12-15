import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  PaymentRepository,
  UpdateWebhookEventStatusOptions,
  ConfirmPaymentAtomicParams,
  ConfirmPaymentAtomicResult,
  FailPaymentAttemptAtomicParams,
  FailPaymentAttemptAtomicResult,
  RecordTimeoutRefundAtomicParams,
  RecordTimeoutRefundAtomicResult,
} from '../../application/ports/PaymentRepository.js';
import type {
  PaymentTransaction,
  PaymentAttempt,
  TransactionLedgerEntry,
  TransactionType,
} from '../../domain/entities/PaymentTransaction.js';
import type {
  PaymentWebhookEvent,
  WebhookProcessingStatus,
} from '../../domain/entities/PaymentWebhookEvent.js';
import type { PaymentStatus, PaymentAttemptStatus } from '../../domain/entities/PaymentStatus.js';
import { PaymentMapper } from '../mappers/PaymentMapper.js';
import { DomainError, ValidationError, NotFoundError, ConflictError } from '../../../../shared/errors/DomainErrors.js';

export const createSupabasePaymentRepository = (supabase: SupabaseClient): PaymentRepository => {
  return {
    async findPaymentById(id: string): Promise<PaymentTransaction | null> {
      const { data, error } = await supabase
        .from('payments')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch payment by ID: ${error.message}`);
      }

      return data ? PaymentMapper.toPaymentTransaction(data) : null;
    },

    async findPaymentByOrderId(orderId: string): Promise<PaymentTransaction | null> {
      const { data, error } = await supabase
        .from('payments')
        .select('*')
        .eq('order_id', orderId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch payment by order ID: ${error.message}`);
      }

      return data ? PaymentMapper.toPaymentTransaction(data) : null;
    },

    async findPaymentByGatewayOrderId(gatewayOrderId: string): Promise<PaymentTransaction | null> {
      const { data, error } = await supabase
        .from('payments')
        .select('*')
        .eq('gateway_order_id', gatewayOrderId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch payment by gateway order ID: ${error.message}`);
      }

      return data ? PaymentMapper.toPaymentTransaction(data) : null;
    },

    async findPaymentByGatewayPaymentId(gatewayPaymentId: string): Promise<PaymentTransaction | null> {
      const { data, error } = await supabase
        .from('payments')
        .select('*')
        .eq('gateway_payment_id', gatewayPaymentId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch payment by gateway payment ID: ${error.message}`);
      }

      return data ? PaymentMapper.toPaymentTransaction(data) : null;
    },

    async findAttemptByGatewayOrderId(gatewayOrderId: string): Promise<PaymentAttempt | null> {
      const { data, error } = await supabase
        .from('payment_attempts')
        .select('*')
        .eq('gateway_order_id', gatewayOrderId)
        .order('attempt_number', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch payment attempt: ${error.message}`);
      }

      return data ? PaymentMapper.toPaymentAttempt(data) : null;
    },

    async findAttemptById(id: string): Promise<PaymentAttempt | null> {
      const { data, error } = await supabase
        .from('payment_attempts')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch payment attempt by ID: ${error.message}`);
      }

      return data ? PaymentMapper.toPaymentAttempt(data) : null;
    },

    async getLatestAttempt(paymentId: string): Promise<PaymentAttempt | null> {
      const { data, error } = await supabase
        .from('payment_attempts')
        .select('*')
        .eq('payment_id', paymentId)
        .order('attempt_number', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch latest payment attempt: ${error.message}`);
      }

      return data ? PaymentMapper.toPaymentAttempt(data) : null;
    },

    async createPayment(
      payment: Omit<PaymentTransaction, 'id' | 'createdAt' | 'updatedAt'>,
    ): Promise<PaymentTransaction> {
      const row = {
        order_id: payment.orderId,
        user_id: payment.userId,
        gateway: payment.gateway,
        gateway_order_id: payment.gatewayOrderId,
        gateway_payment_id: payment.gatewayPaymentId,
        payment_method: payment.paymentMethod || null,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        attempt_number: payment.attemptNumber,
        failure_reason: payment.failureReason,
        paid_at: payment.paidAt,
        metadata: payment.metadata || {},
      };

      const { data, error } = await supabase
        .from('payments')
        .insert(row)
        .select('*')
        .single();

      if (error) {
        throw new DomainError(`Failed to create payment record: ${error.message}`);
      }

      return PaymentMapper.toPaymentTransaction(data);
    },

    async createPaymentAttempt(
      attempt: Omit<PaymentAttempt, 'id' | 'createdAt' | 'updatedAt'>,
    ): Promise<PaymentAttempt> {
      const row = {
        payment_id: attempt.paymentId,
        amount: attempt.amount,
        currency: attempt.currency,
        attempt_number: attempt.attemptNumber,
        gateway: attempt.gateway,
        gateway_order_id: attempt.gatewayOrderId,
        gateway_payment_id: attempt.gatewayPaymentId,
        payment_method: attempt.paymentMethod || null,
        status: attempt.status,
        failure_code: attempt.failureCode,
        failure_message: attempt.failureMessage,
        idempotency_key: attempt.idempotencyKey,
        gateway_response: attempt.gatewayResponse || {},
        initiated_at: attempt.initiatedAt,
        completed_at: attempt.completedAt,
      };

      const { data, error } = await supabase
        .from('payment_attempts')
        .insert(row)
        .select('*')
        .single();

      if (error) {
        throw new DomainError(`Failed to create payment attempt record: ${error.message}`);
      }

      return PaymentMapper.toPaymentAttempt(data);
    },

    async updatePaymentStatus(
      paymentId: string,
      status: PaymentStatus,
      updates?: Partial<PaymentTransaction>,
    ): Promise<PaymentTransaction> {
      const updateData: Record<string, any> = {
        status,
        updated_at: new Date().toISOString(),
      };

      if (updates?.gatewayOrderId !== undefined) updateData.gateway_order_id = updates.gatewayOrderId;
      if (updates?.gatewayPaymentId !== undefined) updateData.gateway_payment_id = updates.gatewayPaymentId;
      if (updates?.paymentMethod !== undefined) updateData.payment_method = updates.paymentMethod;
      if (updates?.attemptNumber !== undefined) updateData.attempt_number = updates.attemptNumber;
      if (updates?.failureReason !== undefined) updateData.failure_reason = updates.failureReason;
      if (updates?.paidAt !== undefined) updateData.paid_at = updates.paidAt;
      if (updates?.metadata !== undefined) updateData.metadata = updates.metadata;

      const { data, error } = await supabase
        .from('payments')
        .update(updateData)
        .eq('id', paymentId)
        .select('*')
        .single();

      if (error) {
        throw new DomainError(`Failed to update payment status: ${error.message}`);
      }

      return PaymentMapper.toPaymentTransaction(data);
    },

    async updateAttemptStatus(
      attemptId: string,
      status: PaymentAttemptStatus,
      updates?: Partial<PaymentAttempt>,
    ): Promise<PaymentAttempt> {
      const updateData: Record<string, any> = {
        status,
        updated_at: new Date().toISOString(),
      };

      if (updates?.gatewayPaymentId !== undefined) updateData.gateway_payment_id = updates.gatewayPaymentId;
      if (updates?.paymentMethod !== undefined) updateData.payment_method = updates.paymentMethod;
      if (updates?.failureCode !== undefined) updateData.failure_code = updates.failureCode;
      if (updates?.failureMessage !== undefined) updateData.failure_message = updates.failureMessage;
      if (updates?.gatewayResponse !== undefined) updateData.gateway_response = updates.gatewayResponse;
      if (updates?.completedAt !== undefined) updateData.completed_at = updates.completedAt;

      const { data, error } = await supabase
        .from('payment_attempts')
        .update(updateData)
        .eq('id', attemptId)
        .select('*')
        .single();

      if (error) {
        throw new DomainError(`Failed to update payment attempt status: ${error.message}`);
      }

      return PaymentMapper.toPaymentAttempt(data);
    },

    async recordWebhookEvent(
      event: Omit<PaymentWebhookEvent, 'id' | 'createdAt'>,
    ): Promise<PaymentWebhookEvent> {
      const row = {
        gateway: event.gateway,
        gateway_event_id: event.gatewayEventId,
        event_type: event.eventType,
        payment_id: event.paymentId,
        payment_attempt_id: event.paymentAttemptId,
        transaction_id: event.transactionId,
        signature_verified: event.signatureVerified,
        processing_status: event.processingStatus,
        payload: event.payload || {},
        raw_body: event.rawBody,
        processing_attempts: event.processingAttempts,
        error_message: event.errorMessage,
        received_at: event.receivedAt,
        processed_at: event.processedAt,
      };

      const { data, error } = await supabase
        .from('payment_webhook_events')
        .insert(row)
        .select('*')
        .single();

      if (error) {
        // Concurrency protection: If row already exists due to unique constraint uq_webhook_event_gateway_event (23505),
        // fetch and return the existing record idempotently instead of throwing
        if (error.code === '23505') {
          const { data: existing } = await supabase
            .from('payment_webhook_events')
            .select('*')
            .eq('gateway', event.gateway)
            .eq('gateway_event_id', event.gatewayEventId)
            .maybeSingle();

          if (existing) {
            return PaymentMapper.toWebhookEvent(existing);
          }
        }
        throw new DomainError(`Failed to record payment webhook event: ${error.message}`);
      }

      return PaymentMapper.toWebhookEvent(data);
    },

    async findWebhookEvent(gateway: string, gatewayEventId: string): Promise<PaymentWebhookEvent | null> {
      const { data, error } = await supabase
        .from('payment_webhook_events')
        .select('*')
        .eq('gateway', gateway)
        .eq('gateway_event_id', gatewayEventId)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to find webhook event: ${error.message}`);
      }

      return data ? PaymentMapper.toWebhookEvent(data) : null;
    },

    async findPendingWebhookEvents(gateway: string, limit = 50): Promise<PaymentWebhookEvent[]> {
      const { data, error } = await supabase
        .from('payment_webhook_events')
        .select('*')
        .eq('gateway', gateway)
        .in('processing_status', ['received', 'processing'])
        .order('received_at', { ascending: true })
        .limit(limit);

      if (error) {
        throw new DomainError(`Failed to find pending webhook events: ${error.message}`);
      }

      return (data || []).map((row) => PaymentMapper.toWebhookEvent(row));
    },

    async updateWebhookEventStatus(
      id: string,
      status: WebhookProcessingStatus,
      options?: UpdateWebhookEventStatusOptions | string,
    ): Promise<void> {
      const isString = typeof options === 'string';
      const errorMessage = isString ? options : options?.errorMessage;
      const paymentId = isString ? undefined : options?.paymentId;
      const paymentAttemptId = isString ? undefined : options?.paymentAttemptId;
      const transactionId = isString ? undefined : options?.transactionId;

      const updatePayload: Record<string, unknown> = {
        processing_status: status,
        error_message: errorMessage || null,
        processed_at: new Date().toISOString(),
      };

      if (paymentId !== undefined) updatePayload.payment_id = paymentId;
      if (paymentAttemptId !== undefined) updatePayload.payment_attempt_id = paymentAttemptId;
      if (transactionId !== undefined) updatePayload.transaction_id = transactionId;

      const { error } = await supabase
        .from('payment_webhook_events')
        .update(updatePayload)
        .eq('id', id);

      if (error) {
        throw new DomainError(`Failed to update webhook event status: ${error.message}`);
      }
    },

    async createTransaction(
      entry: Omit<TransactionLedgerEntry, 'id' | 'createdAt' | 'updatedAt'>,
    ): Promise<TransactionLedgerEntry> {
      const row = {
        payment_id: entry.paymentId,
        currency: entry.currency || 'INR',
        payment_attempt_id: entry.paymentAttemptId || null,
        gateway: entry.gateway || 'razorpay',
        gateway_transaction_id: entry.gatewayTransactionId || null,
        type: entry.type,
        status: entry.status,
        amount: Math.round(entry.amount),
        idempotency_key: entry.idempotencyKey || null,
        gateway_response: entry.gatewayResponse || {},
        failure_code: entry.failureCode || null,
        failure_message: entry.failureMessage || null,
        notes: entry.notes || null,
        processed_at: entry.processedAt || new Date().toISOString(),
      };

      const { data, error } = await supabase
        .from('transactions')
        .insert(row)
        .select('*')
        .single();

      if (error) {
        // If row already exists due to unique index idx_transactions_gateway_reference, fetch and return
        if (error.code === '23505' && entry.gatewayTransactionId) {
          const { data: existing } = await supabase
            .from('transactions')
            .select('*')
            .eq('gateway', entry.gateway || 'razorpay')
            .eq('gateway_transaction_id', entry.gatewayTransactionId)
            .eq('type', entry.type)
            .maybeSingle();

          if (existing) {
            return PaymentMapper.toTransactionLedgerEntry(existing);
          }
        }
        throw new DomainError(`Failed to record transaction ledger entry: ${error.message}`);
      }

      return PaymentMapper.toTransactionLedgerEntry(data);
    },

    async findTransactionByGatewayId(
      gateway: string,
      gatewayTransactionId: string,
      type: TransactionType,
    ): Promise<TransactionLedgerEntry | null> {
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('gateway', gateway)
        .eq('gateway_transaction_id', gatewayTransactionId)
        .eq('type', type)
        .maybeSingle();

      if (error) {
        throw new DomainError(`Failed to fetch transaction: ${error.message}`);
      }

      return data ? PaymentMapper.toTransactionLedgerEntry(data) : null;
    },

    async confirmPaymentAtomically(
      params: ConfirmPaymentAtomicParams,
    ): Promise<ConfirmPaymentAtomicResult> {
      const { data, error } = await supabase.rpc('confirm_payment_atomic', {
        p_payment_attempt_id: params.paymentAttemptId,
        p_gateway_payment_id: params.gatewayPaymentId,
        p_gateway_order_id: params.gatewayOrderId,
        p_amount: params.amount,
        p_currency: params.currency,
        p_payment_method: params.paymentMethod || null,
        p_gateway_response: params.gatewayResponse || {},
      });

      if (error) {
        if (error.code === '55P03' || error.message?.includes('lock timeout')) {
          throw new ConflictError('Lock acquisition timeout during payment confirmation. Please retry.');
        }
        if (
          error.message?.includes('AMOUNT_MISMATCH') ||
          error.message?.includes('CURRENCY_MISMATCH') ||
          error.message?.includes('GATEWAY_ORDER_MISMATCH') ||
          error.message?.includes('INSUFFICIENT_STOCK')
        ) {
          throw new ValidationError(error.message);
        }
        if (
          error.message?.includes('ATTEMPT_NOT_FOUND') ||
          error.message?.includes('ORDER_NOT_FOUND') ||
          error.message?.includes('PAYMENT_NOT_FOUND')
        ) {
          throw new NotFoundError(error.message);
        }
        throw new DomainError(`Failed to confirm payment atomically: ${error.message}`);
      }

      return data as ConfirmPaymentAtomicResult;
    },

    async failPaymentAttemptAtomically(
      params: FailPaymentAttemptAtomicParams,
    ): Promise<FailPaymentAttemptAtomicResult> {
      const { data, error } = await supabase.rpc('fail_payment_attempt_atomic', {
        p_payment_attempt_id: params.paymentAttemptId,
        p_failure_code: params.failureCode,
        p_failure_message: params.failureMessage,
        p_gateway_payment_id: params.gatewayPaymentId || null,
        p_record_failed_transaction: Boolean(params.recordFailedTransaction),
      });

      if (error) {
        if (error.code === '55P03' || error.message?.includes('lock timeout')) {
          throw new ConflictError('Lock acquisition timeout during payment failure recording. Please retry.');
        }
        if (error.message?.includes('ATTEMPT_NOT_FOUND')) {
          throw new NotFoundError(error.message);
        }
        throw new DomainError(`Failed to record payment attempt failure atomically: ${error.message}`);
      }

      return data as FailPaymentAttemptAtomicResult;
    },

    async recordTimeoutRefundAtomically(
      params: RecordTimeoutRefundAtomicParams,
    ): Promise<RecordTimeoutRefundAtomicResult> {
      const { data, error } = await supabase.rpc('record_timeout_refund_atomic', {
        p_payment_attempt_id: params.paymentAttemptId,
        p_gateway_payment_id: params.gatewayPaymentId,
        p_gateway_refund_id: params.gatewayRefundId,
        p_refund_status: params.refundStatus,
        p_amount: params.amount,
        p_currency: params.currency,
        p_payment_method: params.paymentMethod || null,
        p_reason: params.reason || null,
        p_gateway_response: params.gatewayResponse || {},
      });

      if (error) {
        if (error.code === '55P03' || error.message?.includes('lock timeout')) {
          throw new ConflictError('Lock acquisition timeout while recording refund. Please retry.');
        }
        if (
          error.message?.includes('AMOUNT_MISMATCH') ||
          error.message?.includes('CURRENCY_MISMATCH')
        ) {
          throw new ValidationError(error.message);
        }
        if (
          error.message?.includes('ATTEMPT_NOT_FOUND') ||
          error.message?.includes('ORDER_NOT_FOUND') ||
          error.message?.includes('PAYMENT_NOT_FOUND')
        ) {
          throw new NotFoundError(error.message);
        }
        throw new DomainError(`Failed to record refund atomically: ${error.message}`);
      }

      return data as RecordTimeoutRefundAtomicResult;
    },

    async findPaymentsForAdmin(params) {
      const page = Math.max(1, Number(params.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let query = supabase
        .from('payments')
        .select(
          `
          *,
          order:orders (id, order_number, status, payment_status, payment_method, customer_name, grand_total)
        `,
          { count: 'exact' },
        )
        .order('created_at', { ascending: false });

      if (params.status && params.status !== 'all') {
        const statuses = params.status.split(',').map((s) => s.trim()).filter(Boolean);
        if (statuses.length === 1) query = query.eq('status', statuses[0]);
        else if (statuses.length > 1) query = query.in('status', statuses);
      }
      if (params.gateway && params.gateway !== 'all') {
        query = query.eq('gateway', params.gateway.trim());
      }
      if (params.paymentMethod && params.paymentMethod !== 'all') {
        query = query.eq('payment_method', params.paymentMethod.trim());
      }
      if (params.dateFrom) query = query.gte('created_at', params.dateFrom);
      if (params.dateTo) query = query.lte('created_at', params.dateTo);
      if (params.search && params.search.trim()) {
        const q = params.search.trim();
        query = query.or(`gateway_order_id.ilike.%${q}%,gateway_payment_id.ilike.%${q}%`);
      }

      const { data, error, count } = await query.range(from, to);
      if (error) throw new DomainError(`Failed to fetch admin payments: ${error.message}`);

      const rows = data || [];
      const paymentIds = rows.map((r: any) => r.id).filter(Boolean);
      const attemptsMap = new Map<string, any>();
      if (paymentIds.length > 0) {
        const { data: attempts } = await supabase
          .from('payment_attempts')
          .select('payment_id, attempt_number, status, failure_code, failure_message, gateway_payment_id, created_at')
          .in('payment_id', paymentIds)
          .order('attempt_number', { ascending: false });

        for (const a of attempts || []) {
          if (!attemptsMap.has(a.payment_id)) {
            attemptsMap.set(a.payment_id, a);
          }
        }
      }

      const items = rows.map((row: any) => {
        const ord = Array.isArray(row.order) ? row.order[0] : row.order;
        const latestAttempt = attemptsMap.get(row.id) || null;
        return {
          id: row.id,
          orderId: row.order_id,
          orderNumber: ord?.order_number ?? null,
          orderStatus: ord?.status ?? null,
          customerName: ord?.customer_name ?? null,
          userId: row.user_id,
          gateway: row.gateway,
          gatewayOrderId: row.gateway_order_id ?? null,
          gatewayPaymentId: row.gateway_payment_id ?? latestAttempt?.gateway_payment_id ?? null,
          paymentMethod: row.payment_method ?? ord?.payment_method ?? 'online',
          amount: Number(row.amount || 0),
          currency: row.currency || 'INR',
          status: row.status,
          paidAt: row.paid_at ?? null,
          failureReason: row.failure_reason ?? latestAttempt?.failure_message ?? null,
          latestAttempt,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });

      const total = count || 0;
      return {
        items,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    },

    async findPaymentDetailForAdmin(paymentId: string) {
      const { data: payment, error } = await supabase
        .from('payments')
        .select('*, order:orders(id, order_number, status, payment_status, customer_name, grand_total, created_at)')
        .eq('id', paymentId)
        .maybeSingle();

      if (error) throw new DomainError(`Failed to fetch payment detail: ${error.message}`);
      if (!payment) return null;

      const [{ data: attempts }, { data: transactions }, { data: webhooks }] = await Promise.all([
        supabase
          .from('payment_attempts')
          .select('*')
          .eq('payment_id', paymentId)
          .order('attempt_number', { ascending: false }),
        supabase
          .from('transactions')
          .select('*')
          .eq('payment_id', paymentId)
          .order('created_at', { ascending: false }),
        supabase
          .from('payment_webhook_events')
          .select('*')
          .eq('payment_id', paymentId)
          .order('received_at', { ascending: false }),
      ]);

      return {
        payment,
        attempts: attempts || [],
        transactions: transactions || [],
        webhooks: (webhooks || []).map((w: any) => PaymentMapper.toWebhookEvent(w)),
      };
    },

    async findWebhookEventsForAdmin(params) {
      const page = Math.max(1, Number(params.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let query = supabase
        .from('payment_webhook_events')
        .select('*', { count: 'exact' })
        .order('received_at', { ascending: false });

      if (params.status && params.status !== 'all') {
        query = query.eq('processing_status', params.status.trim());
      }
      if (params.eventType && params.eventType !== 'all') {
        query = query.eq('event_type', params.eventType.trim());
      }
      if (params.search && params.search.trim()) {
        const q = params.search.trim();
        query = query.or(`gateway_event_id.ilike.%${q}%,event_type.ilike.%${q}%,error_message.ilike.%${q}%`);
      }

      const { data, error, count } = await query.range(from, to);
      if (error) throw new DomainError(`Failed to fetch webhook events: ${error.message}`);

      const total = count || 0;
      return {
        items: (data || []).map((row: any) => PaymentMapper.toWebhookEvent(row)),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    },

    async findWebhookEventById(id: string) {
      const { data, error } = await supabase
        .from('payment_webhook_events')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw new DomainError(`Failed to load webhook event: ${error.message}`);
      return data ? PaymentMapper.toWebhookEvent(data) : null;
    },

    async getPaymentMonitoringMetrics(params) {
      let query = supabase.from('payments').select('id, status, amount, payment_method, gateway');
      if (params?.dateFrom) query = query.gte('created_at', params.dateFrom);
      if (params?.dateTo) query = query.lte('created_at', params.dateTo);

      const [{ data: payments, error: pErr }, { data: failedAttempts }, { count: failedWebhooks }] =
        await Promise.all([
          query,
          supabase
            .from('payment_attempts')
            .select('failure_code, failure_message')
            .eq('status', 'failed')
            .limit(500),
          supabase
            .from('payment_webhook_events')
            .select('*', { count: 'exact', head: true })
            .eq('processing_status', 'failed'),
        ]);

      if (pErr) throw new DomainError(`Failed to compute payment metrics: ${pErr.message}`);

      const rows = payments || [];
      let totalPaidCount = 0;
      let totalPaidAmount = 0;
      let failedCount = 0;
      let failedAmount = 0;
      let pendingCount = 0;
      let codCount = 0;
      let onlineCount = 0;

      for (const p of rows) {
        const amt = Number(p.amount || 0);
        if (p.payment_method === 'cod') codCount += 1;
        else onlineCount += 1;

        if (['paid', 'partially_refunded', 'refunded'].includes(p.status)) {
          totalPaidCount += 1;
          totalPaidAmount += amt;
        } else if (p.status === 'failed') {
          failedCount += 1;
          failedAmount += amt;
        } else if (['pending', 'processing', 'authorized'].includes(p.status)) {
          pendingCount += 1;
        }
      }

      const failureReasonCounts = new Map<string, number>();
      for (const a of failedAttempts || []) {
        const key = a.failure_code || a.failure_message || 'UNKNOWN_FAILURE';
        failureReasonCounts.set(key, (failureReasonCounts.get(key) || 0) + 1);
      }

      const topFailureReasons = Array.from(failureReasonCounts.entries())
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);

      const totalCount = rows.length;
      const failureRatePercent =
        totalCount > 0 ? Number(((failedCount / totalCount) * 100).toFixed(2)) : 0;

      return {
        totalPayments: totalCount,
        paidCount: totalPaidCount,
        paidAmount: totalPaidAmount,
        failedCount,
        failedAmount,
        pendingCount,
        codCount,
        onlineCount,
        failureRatePercent,
        failedWebhooksCount: failedWebhooks || 0,
        topFailureReasons,
      };
    },
  };
};
