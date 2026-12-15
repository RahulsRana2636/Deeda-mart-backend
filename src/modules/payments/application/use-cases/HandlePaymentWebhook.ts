import type { PaymentRepository } from '../ports/PaymentRepository.js';
import type { PaymentGatewayPort } from '../ports/PaymentGatewayPort.js';
import type { OrderPaymentPort } from '../ports/OrderPaymentPort.js';
import type { RefundRepository } from '../ports/RefundRepository.js';
import type { InventoryRepository } from '../../../inventory/application/ports/InventoryRepository.js';
import type { InventoryAlertService } from '../../../inventory/application/services/InventoryAlertService.js';
import type {
  PaymentWebhookInputDTO,
  PaymentWebhookOutputDTO,
} from '../dto/PaymentWebhookDTO.js';
import type { PaymentMethod } from '../../domain/entities/PaymentTransaction.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';
import { logger } from '../../../../shared/logger/Logger.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface HandlePaymentWebhookDependencies {
  paymentRepository: PaymentRepository;
  paymentGateway: PaymentGatewayPort;
  orderPaymentPort: OrderPaymentPort;
  refundRepository?: RefundRepository;
  inventoryRepository?: InventoryRepository;
  inventoryAlertService?: InventoryAlertService;
  eventBus?: IEventBus;
}

export type HandlePaymentWebhookUseCase = (
  input: PaymentWebhookInputDTO,
) => Promise<PaymentWebhookOutputDTO>;

const ALLOWED_METHODS: PaymentMethod[] = ['upi', 'card', 'netbanking', 'wallet', 'emi', 'cod'];

const normalizePaymentMethod = (method?: string | null): PaymentMethod | null => {
  if (!method) return null;
  const lower = method.toLowerCase();
  return (ALLOWED_METHODS.find((m) => m === lower) as PaymentMethod) || null;
};

export const createHandlePaymentWebhook = ({
  paymentRepository,
  paymentGateway,
  orderPaymentPort,
  refundRepository,
  inventoryRepository,
  inventoryAlertService,
  eventBus,
}: HandlePaymentWebhookDependencies): HandlePaymentWebhookUseCase => {
  return async (input: PaymentWebhookInputDTO): Promise<PaymentWebhookOutputDTO> => {
    const { rawBody, signatureHeader } = input;

    if (!rawBody) {
      throw new ValidationError('Webhook raw body is required');
    }
    if (!signatureHeader || signatureHeader.trim() === '') {
      throw new ValidationError('Webhook signature header is required');
    }

    // 1. Cryptographic HMAC verification of webhook payload
    const isSignatureValid = paymentGateway.verifyWebhookSignature(rawBody, signatureHeader.trim());
    if (!isSignatureValid) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.WEBHOOK_FAILED, {
          eventId: input.eventIdHeader,
          eventType: 'signature_verification',
          errorMessage: 'Invalid webhook signature',
        }),
      );
      throw new ValidationError('Invalid webhook signature');
    }

    // 2. Parse gateway event (with eventIdHeader priority)
    const event = paymentGateway.parseWebhookEvent(rawBody, input.eventIdHeader);

    // 3. Deduplication check: verify if event was already recorded and handled
    const existingEvent = await paymentRepository.findWebhookEvent('razorpay', event.eventId);
    if (existingEvent && existingEvent.processingStatus === 'processed') {
      return {
        received: true,
        processed: true,
        eventId: event.eventId,
        eventType: event.eventType,
        message: 'Event already processed (idempotent replay)',
      };
    }
    if (existingEvent && existingEvent.processingStatus === 'ignored') {
      return {
        received: true,
        processed: false,
        eventId: event.eventId,
        eventType: event.eventType,
        message: 'Event already ignored (idempotent replay)',
      };
    }

    // 4. Durably record the incoming event in payment_webhook_events
    let recordedEvent = existingEvent;
    if (!recordedEvent) {
      recordedEvent = await paymentRepository.recordWebhookEvent({
        gateway: 'razorpay',
        gatewayEventId: event.eventId,
        eventType: event.eventType,
        paymentId: null,
        paymentAttemptId: null,
        transactionId: null,
        signatureVerified: true,
        processingStatus: 'processing',
        payload: event.payload,
        rawBody: typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8'),
        processingAttempts: 1,
        errorMessage: null,
        receivedAt: new Date().toISOString(),
        processedAt: null,
      });
    }

    let resolvedPaymentId: string | null = null;
    let resolvedAttemptId: string | null = null;
    let resolvedTransactionId: string | null = null;
    let isIgnoredEvent = false;
    let ignoreMessage = 'Event ignored by policy';

    try {
      // 5. Event processing by type
      if (event.eventType === 'payment.captured' || event.eventType === 'order.paid') {
        if (event.gatewayOrderId) {
          const attempt = await paymentRepository.findAttemptByGatewayOrderId(event.gatewayOrderId);
          if (attempt) {
            resolvedAttemptId = attempt.id;
            resolvedPaymentId = attempt.paymentId;

            const payment = await paymentRepository.findPaymentById(attempt.paymentId);
            if (payment) {
              if (payment.status === 'refunded') {
                isIgnoredEvent = true;
                ignoreMessage = 'Event ignored: payment already refunded';
              } else {
                // Critical Rule 1: Validate currency is strictly INR
                if (event.currency && event.currency.toUpperCase() !== 'INR') {
                  const currencyError = `Webhook currency mismatch: expected INR, got ${event.currency}`;
                  await paymentRepository.updateWebhookEventStatus(recordedEvent.id, 'failed', {
                    errorMessage: currencyError,
                    paymentId: payment.id,
                    paymentAttemptId: attempt.id,
                  });
                  throw new ValidationError(currencyError);
                }

                // Critical Rule 2: Validate integer paise amount matches expected internal payment amount
                if (
                  event.amount !== undefined &&
                  Math.round(event.amount * 100) !== Math.round(payment.amount * 100)
                ) {
                  const mismatchError = `Webhook amount mismatch: gateway amount ${event.amount} !== payment amount ${payment.amount}`;
                  await paymentRepository.updateWebhookEventStatus(recordedEvent.id, 'failed', {
                    errorMessage: mismatchError,
                    paymentId: payment.id,
                    paymentAttemptId: attempt.id,
                  });
                  throw new ValidationError(mismatchError);
                }

                // Extract payment method if provided by gateway
                const detectedMethod = normalizePaymentMethod(event.method) || payment.paymentMethod || null;

                // 5. Atomic confirmation: executes attempt update, payment update, overpayment tracking, transaction ledger, and order history
                try {
                  const confirmResult = await paymentRepository.confirmPaymentAtomically({
                    paymentAttemptId: attempt.id,
                    gatewayPaymentId: event.gatewayPaymentId || attempt.gatewayPaymentId || '',
                    gatewayOrderId: event.gatewayOrderId || attempt.gatewayOrderId || '',
                    amount: payment.amount,
                    currency: payment.currency || 'INR',
                    paymentMethod: detectedMethod,
                    gatewayResponse: (event.payload as unknown as Record<string, unknown>) || {},
                  });

                  resolvedTransactionId = confirmResult.transactionId;

                  // Only advance order fulfillment if active normal capture (no duplicate fulfillment on overpayments)
                  if (!confirmResult.isIdempotentReplay && !confirmResult.isOverpayment && confirmResult.orderStatus === 'placed') {
                    await orderPaymentPort.confirmOrderPayment(payment.orderId, payment.id);

                    eventBus?.publishAsync(
                      createDomainEvent(NOTIFICATION_EVENTS.PAYMENT_SUCCEEDED, {
                        orderId: payment.orderId,
                        paymentId: payment.id,
                        gatewayPaymentId: event.gatewayPaymentId || attempt.gatewayPaymentId || '',
                        amount: payment.amount,
                        currency: payment.currency || 'INR',
                        paymentMethod: detectedMethod,
                        paidAt: confirmResult.paidAt || new Date().toISOString(),
                      }),
                    );

                    eventBus?.publishAsync(
                      createDomainEvent(NOTIFICATION_EVENTS.ORDER_PLACED, {
                        orderId: payment.orderId,
                        source: 'online_payment',
                      }),
                    );

                    if (inventoryAlertService) {
                      void inventoryAlertService.evaluateOrderProductsAndNotify(payment.orderId).catch(() => {});
                    }
                  } else if (
                    !confirmResult.isIdempotentReplay &&
                    (confirmResult.isOverpayment ||
                      confirmResult.orderStatus === 'cancelled' ||
                      confirmResult.orderStatus === 'partially_cancelled')
                  ) {
                    eventBus?.publishAsync(
                      createDomainEvent(NOTIFICATION_EVENTS.REFUND_EXCEPTION, {
                        orderId: payment.orderId,
                        paymentId: payment.id,
                        gatewayPaymentId: event.gatewayPaymentId || undefined,
                        amount: payment.amount,
                        currency: payment.currency || 'INR',
                        reason: confirmResult.isOverpayment
                          ? 'Overpayment / dual capture detected on payment'
                          : `Payment captured on ${confirmResult.orderStatus} order; manual refund reconciliation needed`,
                      }),
                    );
                  }
                } catch (confirmErr: unknown) {
                  const errMessage = confirmErr instanceof Error ? confirmErr.message : '';
                  const isStockUnavailable =
                    errMessage.includes('INSUFFICIENT_STOCK') ||
                    errMessage.includes('PRODUCT_NOT_FOUND');

                  if (
                    isStockUnavailable &&
                    event.gatewayPaymentId &&
                    paymentGateway.refundPayment &&
                    paymentRepository.recordTimeoutRefundAtomically
                  ) {
                    const refundRes = await paymentGateway.refundPayment({
                      gatewayPaymentId: event.gatewayPaymentId,
                      amount: payment.amount,
                      notes: {
                        orderId: payment.orderId,
                        paymentId: payment.id,
                        reason: 'LATE_WEBHOOK_OUT_OF_STOCK_AUTO_REFUND',
                      },
                    });

                    const refundRecord = await paymentRepository.recordTimeoutRefundAtomically({
                      paymentAttemptId: attempt.id,
                      gatewayPaymentId: event.gatewayPaymentId,
                      gatewayRefundId: refundRes.gatewayRefundId,
                      refundStatus: refundRes.status,
                      amount: payment.amount,
                      currency: payment.currency || 'INR',
                      paymentMethod: detectedMethod,
                      reason: 'Item went out of stock before payment confirmation completed; automatic refund initiated',
                      gatewayResponse: refundRes.rawResponse || {},
                    });

                    resolvedTransactionId = refundRecord.transactionId;

                    const refundEventPayload = {
                      orderId: payment.orderId,
                      paymentId: payment.id,
                      refundId: refundRes.gatewayRefundId,
                      amount: payment.amount,
                      currency: payment.currency || 'INR',
                      reason: 'Item went out of stock before payment confirmation completed',
                      refundStatus: refundRes.status,
                    };
                    eventBus?.publishAsync(
                      createDomainEvent(NOTIFICATION_EVENTS.REFUND_INITIATED, refundEventPayload),
                    );
                    if (refundRes.status === 'processed') {
                      eventBus?.publishAsync(
                        createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, refundEventPayload),
                      );
                    }
                  } else {
                    throw confirmErr;
                  }
                }
              }
            }
          }
        }
      } else if (event.eventType === 'payment.failed') {
        if (event.gatewayOrderId) {
          const attempt = await paymentRepository.findAttemptByGatewayOrderId(event.gatewayOrderId);
          if (attempt) {
            resolvedAttemptId = attempt.id;
            resolvedPaymentId = attempt.paymentId;

            const existingPayment = await paymentRepository.findPaymentById(attempt.paymentId);
            if (existingPayment?.status === 'refunded') {
              isIgnoredEvent = true;
              ignoreMessage = 'Event ignored: payment already refunded';
            } else if (attempt.status !== 'succeeded') {
              const failResult = await paymentRepository.failPaymentAttemptAtomically({
                paymentAttemptId: attempt.id,
                failureCode: event.errorCode || 'GATEWAY_PAYMENT_FAILED',
                failureMessage: event.errorDescription || 'Payment declined by your bank or card issuer',
                gatewayPaymentId: event.gatewayPaymentId || null,
              });

              const payment = existingPayment || await paymentRepository.findPaymentById(attempt.paymentId);
              // Protect against out-of-order race: never mark order failed if stale attempt or already paid!
              if (payment && !failResult.isStaleAttempt && failResult.paymentStatus !== 'paid') {
                const failReason = event.errorDescription || 'Payment declined by your bank or card issuer';
                await orderPaymentPort.failOrderPayment(
                  payment.orderId,
                  event.errorDescription || 'Payment failed',
                );
                eventBus?.publishAsync(
                  createDomainEvent(NOTIFICATION_EVENTS.PAYMENT_FAILED, {
                    orderId: payment.orderId,
                    paymentId: payment.id,
                    reason: failReason,
                    failureCode: event.errorCode || 'GATEWAY_PAYMENT_FAILED',
                  }),
                );
              }
            }
          }
        }
      } else if (event.eventType === 'payment.authorized') {
        // Razorpay authorization: Record attempt as authorized without confirming order
        if (event.gatewayOrderId) {
          const attempt = await paymentRepository.findAttemptByGatewayOrderId(event.gatewayOrderId);
          if (attempt) {
            resolvedAttemptId = attempt.id;
            resolvedPaymentId = attempt.paymentId;

            const existingPayment = await paymentRepository.findPaymentById(attempt.paymentId);
            if (existingPayment?.status === 'refunded') {
              isIgnoredEvent = true;
              ignoreMessage = 'Event ignored: payment already refunded';
            } else if (attempt.status !== 'succeeded') {
              await paymentRepository.updateAttemptStatus(attempt.id, 'authorized', {
                gatewayPaymentId: event.gatewayPaymentId || attempt.gatewayPaymentId,
                completedAt: new Date().toISOString(),
              });
            }
          }
        }
      } else if (
        event.eventType === 'refund.processed' ||
        event.eventType === 'refund.created' ||
        event.eventType === 'refund.failed'
      ) {
        const trackedRefund =
          refundRepository && event.gatewayRefundId
            ? await refundRepository.findRefundByGatewayRefundId(event.gatewayRefundId)
            : null;

        if (trackedRefund && refundRepository) {
          resolvedPaymentId = trackedRefund.paymentId;
          if (event.eventType === 'refund.failed') {
            await refundRepository.markRefundExceptionAtomically({
              refundId: trackedRefund.id,
              failureCode: event.errorCode || 'WEBHOOK_REFUND_FAILED',
              failureMessage: event.errorDescription || 'Gateway reported refund failure',
              actorRole: 'system',
            });
            eventBus?.publishAsync(
              createDomainEvent(NOTIFICATION_EVENTS.REFUND_EXCEPTION, {
                orderId: trackedRefund.orderId,
                paymentId: trackedRefund.paymentId || undefined,
                gatewayPaymentId: event.gatewayPaymentId || undefined,
                amount: trackedRefund.approvedAmount,
                currency: trackedRefund.currency,
                reason: `Refund ${trackedRefund.refundNumber} failed at gateway: ${event.errorDescription || 'Unknown error'}`,
              }),
            );
          } else if (event.eventType === 'refund.processed') {
            const shouldRestock = event.refundNotes?.restock === 'true';
            const fin = await refundRepository.finalizeRefundAtomically({
              refundId: trackedRefund.id,
              gatewayRefundId: event.gatewayRefundId || trackedRefund.gatewayRefundId,
              refundStatus: 'succeeded',
              restock: shouldRestock,
              actorRole: 'system',
              notes: 'Confirmed by Razorpay refund.processed webhook',
              gatewayResponse: (event.payload as unknown as Record<string, unknown>) || {},
            });
            resolvedTransactionId = fin.transactionId;
            if (!fin.isIdempotentReplay) {
              eventBus?.publishAsync(
                createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
                  orderId: trackedRefund.orderId,
                  paymentId: trackedRefund.paymentId || undefined,
                  refundId: event.gatewayRefundId || null,
                  amount: trackedRefund.approvedAmount,
                  currency: trackedRefund.currency,
                  reason: trackedRefund.reason,
                  refundStatus: 'processed',
                }),
              );
            }
          }
        } else if (
          event.eventType !== 'refund.failed' &&
          event.gatewayPaymentId &&
          paymentRepository.findPaymentByGatewayPaymentId &&
          inventoryRepository
        ) {
          const payment = await paymentRepository.findPaymentByGatewayPaymentId(event.gatewayPaymentId);
          if (payment) {
            resolvedPaymentId = payment.id;
            const shouldRestock = event.refundNotes?.restock === 'true';
            const refundRes = await inventoryRepository.restockForRefundAtomically({
              orderId: payment.orderId,
              restock: shouldRestock,
              refundReference: event.gatewayRefundId || event.eventId,
              refundAmount: event.amount ?? payment.amount,
              reason: event.refundNotes?.reason || 'Gateway refund webhook processed',
              actorRole: 'system',
              idempotencyKey: `webhook-refund:${event.gatewayRefundId || event.eventId}`,
            });
            resolvedTransactionId = refundRes.transactionId;
            if (!refundRes.isIdempotentReplay && event.eventType === 'refund.processed') {
              eventBus?.publishAsync(
                createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
                  orderId: payment.orderId,
                  paymentId: payment.id,
                  refundId: event.gatewayRefundId || null,
                  amount: event.amount ?? payment.amount,
                  currency: event.currency || payment.currency || 'INR',
                  reason: event.refundNotes?.reason || 'Gateway refund processed',
                  refundStatus: 'processed',
                }),
              );
            }
          } else {
            isIgnoredEvent = true;
          }
        } else {
          isIgnoredEvent = true;
        }
      } else {
        // Unknown or unsupported event type: Ignored by policy
        isIgnoredEvent = true;
      }

      // 6. Mark event status and link foreign keys
      const finalStatus = isIgnoredEvent ? 'ignored' : 'processed';
      await paymentRepository.updateWebhookEventStatus(recordedEvent.id, finalStatus, {
        paymentId: resolvedPaymentId,
        paymentAttemptId: resolvedAttemptId,
        transactionId: resolvedTransactionId,
      });

      return {
        received: true,
        processed: !isIgnoredEvent,
        eventId: event.eventId,
        eventType: event.eventType,
        message: isIgnoredEvent ? ignoreMessage : 'Webhook processed successfully',
      };
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown webhook processing error';
      logger.error('Razorpay webhook processing failed', {
        eventId: event.eventId,
        eventType: event.eventType,
        gatewayOrderId: event.gatewayOrderId,
        error: errorMessage,
      });
      await paymentRepository.updateWebhookEventStatus(recordedEvent.id, 'failed', errorMessage);
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.WEBHOOK_FAILED, {
          eventId: event.eventId,
          eventType: event.eventType,
          gatewayOrderId: event.gatewayOrderId,
          errorMessage,
        }),
      );
      throw err;
    }
  };
};
