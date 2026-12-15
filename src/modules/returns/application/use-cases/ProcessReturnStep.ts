import type { ReturnRepository } from '../ports/ReturnRepository.js';
import type { ProcessReturnStepInputDTO, ReturnRequestDTO } from '../dto/ReturnDTO.js';
import { RETURN_INSPECTION_CONDITIONS } from '../../domain/entities/ReturnRequest.js';
import type { ProcessOrderRefundUseCase } from '../../../payments/application/use-cases/ProcessOrderRefund.js';
import type { RefundRepository } from '../../../payments/application/ports/RefundRepository.js';
import type { PaymentGatewayPort } from '../../../payments/application/ports/PaymentGatewayPort.js';
import type { ShipmentRepository } from '../../../shipments/application/ports/ShipmentRepository.js';
import type { ShippingProviderRegistry } from '../../../shipments/infrastructure/providers/ShippingProviderRegistry.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface ProcessReturnStepDependencies {
  returnRepository: ReturnRepository;
  processOrderRefund?: ProcessOrderRefundUseCase;
  refundRepository?: RefundRepository;
  paymentGateway?: PaymentGatewayPort;
  shipmentRepository?: ShipmentRepository;
  shippingProviderRegistry?: ShippingProviderRegistry;
  eventBus?: IEventBus;
}

export type ProcessReturnStepUseCase = (
  input: ProcessReturnStepInputDTO,
) => Promise<ReturnRequestDTO & { refundResult?: Record<string, unknown> | null }>;

export const createProcessReturnStep = ({
  returnRepository,
  processOrderRefund,
  refundRepository,
  paymentGateway,
  shipmentRepository,
  shippingProviderRegistry,
  eventBus,
}: ProcessReturnStepDependencies): ProcessReturnStepUseCase => {
  const triggerReturnOrderRefund = async (
    existing: ReturnRequestDTO,
    input: ProcessReturnStepInputDTO,
    restockEligible: boolean,
    reasonSuffix: string,
    overrideIdempotencyKey?: string,
  ): Promise<Record<string, unknown> | null> => {
    if (!processOrderRefund) return null;
    const shouldRestock =
      input.restockOverride !== undefined ? input.restockOverride : restockEligible;

    const res = await processOrderRefund({
      orderId: existing.orderId,
      sellerOrderId: existing.sellerOrderId,
      returnRequestId: existing.id,
      items: existing.items.map((item) => ({
        orderItemId: item.orderItemId,
        quantity: item.quantity,
      })),
      restock: shouldRestock,
      refundAmount:
        input.refundAmount && input.refundAmount > 0
          ? input.refundAmount
          : existing.approvedRefundAmount ?? existing.requestedRefundAmount,
      refundType: 'return_partial',
      reason: `Return ${existing.returnNumber} ${reasonSuffix}`,
      idempotencyKey:
        overrideIdempotencyKey || input.idempotencyKey || `return-refund:${existing.id}`,
      movementType: 'return_restock',
      payoutDestination: existing.payoutDestination,
      actorId: input.actorId,
      actorRole: input.actorRole,
    });

    return res as unknown as Record<string, unknown>;
  };

  return async (input) => {
    if (!input.actorId) {
      throw new UnauthorizedError('Authentication required to process return.');
    }
    if (!input.returnId?.trim()) {
      throw new ValidationError('returnId is required.');
    }

    const existing = await returnRepository.findById(input.returnId.trim());
    if (!existing) {
      throw new NotFoundError(`Return request ${input.returnId} not found.`);
    }

    if (input.action === 'complete_refund') {
      if (
        input.actorRole !== 'admin' &&
        !(input.actorRole === 'shopkeeper' && existing.sellerId === input.actorId)
      ) {
        throw new ForbiddenError('Only the seller or admin can complete this return refund.');
      }
      if (existing.resolutionType !== 'refund') {
        throw new ValidationError('complete_refund is only valid for refund return requests.');
      }
      if (existing.status === 'completed') {
        return { ...existing, refundResult: null };
      }
      if (existing.status !== 'inspected') {
        throw new ValidationError('Only inspected return requests can complete a pending refund.');
      }

      let refundResult: Record<string, unknown> | null = null;
      const existingRefund = refundRepository?.findRefundByReturnRequestId
        ? await refundRepository.findRefundByReturnRequestId(existing.id)
        : null;

      if (existingRefund && existingRefund.status === 'pending' && refundRepository) {
        if (existingRefund.gatewayRefundId && paymentGateway?.fetchRefund) {
          const latest = await paymentGateway.fetchRefund(existingRefund.gatewayRefundId);
          const latestStatus = (latest.status || '').toLowerCase();
          if (latestStatus === 'processed' || latestStatus === 'succeeded') {
            const fin = await refundRepository.finalizeRefundAtomically({
              refundId: existingRefund.id,
              gatewayRefundId: latest.gatewayRefundId,
              refundStatus: 'succeeded',
              restock: existingRefund.restockApplied || Boolean(existing.restockEligible),
              movementType: 'return_restock',
              actorId: input.actorId,
              actorRole: input.actorRole,
              notes: `Confirmed on return refund completion for ${existing.returnNumber}`,
              gatewayResponse: latest.rawResponse || {},
            });
            if (!fin.isIdempotentReplay) {
              eventBus?.publishAsync(
                createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
                  orderId: existing.orderId,
                  refundId: latest.gatewayRefundId,
                  refundRecordId: existingRefund.id,
                  refundNumber: existingRefund.refundNumber,
                  amount: existingRefund.approvedAmount,
                  currency: existingRefund.currency,
                  reason: existingRefund.reason,
                  refundStatus: 'succeeded',
                }),
              );
            }
            refundResult = fin as unknown as Record<string, unknown>;
          } else {
            refundResult = {
              success: true,
              refundId: existingRefund.id,
              refundNumber: existingRefund.refundNumber,
              refundStatus: latestStatus || 'pending',
            };
          }
        }
      } else if (existingRefund && existingRefund.status === 'processing' && refundRepository) {
        const fin = await refundRepository.finalizeRefundAtomically({
          refundId: existingRefund.id,
          manualPayoutReference: `MANUAL-${existingRefund.refundNumber}`,
          refundStatus: 'succeeded',
          restock: Boolean(existing.restockEligible),
          movementType: 'return_restock',
          actorId: input.actorId,
          actorRole: input.actorRole,
          notes: `Completed return refund for ${existing.returnNumber}`,
        });
        if (!fin.isIdempotentReplay) {
          eventBus?.publishAsync(
            createDomainEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
              orderId: existing.orderId,
              refundId: existingRefund.refundNumber,
              refundRecordId: existingRefund.id,
              refundNumber: existingRefund.refundNumber,
              amount: existingRefund.approvedAmount,
              currency: existingRefund.currency,
              reason: existingRefund.reason,
              refundStatus: 'succeeded',
            }),
          );
        }
        refundResult = fin as unknown as Record<string, unknown>;
      } else if (
        !existingRefund ||
        existingRefund.status === 'failed' ||
        existingRefund.status === 'exception'
      ) {
        const retryKey = existingRefund
          ? `return-refund-retry:${existing.id}:${Date.now()}`
          : undefined;
        refundResult = await triggerReturnOrderRefund(
          existing,
          input,
          Boolean(existing.restockEligible),
          `inspected (${existing.inspectionCondition || 'verified'})`,
          retryKey,
        );
      } else if (existingRefund.status === 'succeeded') {
        refundResult = {
          success: true,
          refundId: existingRefund.id,
          refundNumber: existingRefund.refundNumber,
          refundStatus: 'succeeded',
        };
      }

      const refreshed = await returnRepository.findById(existing.id);
      if (!refreshed) {
        throw new NotFoundError(`Return request ${existing.id} not found after update.`);
      }
      return { ...refreshed, refundResult };
    }

    if (input.action === 'inspect') {
      if (!input.inspectionCondition || !RETURN_INSPECTION_CONDITIONS.includes(input.inspectionCondition)) {
        throw new ValidationError('Valid inspectionCondition is required (resellable, damaged, defective, wrong_item, missing_parts, unopened).');
      }
    }

    let replacementShipmentId: string | undefined;
    if (input.action === 'dispatch_replacement' && shipmentRepository && shippingProviderRegistry) {
      try {
        const provider = shippingProviderRegistry.get();
        const courierCode = input.courierCode || 'delhivery';
        const trackingRes = await provider.createShipment({
          sellerOrderId: existing.sellerOrderId,
          sellerOrderNumber: existing.sellerOrderNumber || existing.sellerOrderId,
          courierCode,
          serviceType: input.serviceType || 'surface',
          destinationPostalCode: '400001',
          destinationCity: 'Destination',
          destinationState: 'MH',
          weightGrams: 500,
          dimensionsCm: { length: 20, width: 15, height: 10 },
          isCod: false,
          codAmount: 0,
        });

        const shipment = await shipmentRepository.createShipmentAtomically({
          sellerOrderId: existing.sellerOrderId,
          userId: input.actorId,
          userRole: input.actorRole,
          provider: trackingRes.provider,
          courierCode,
          courierName: trackingRes.courierName,
          serviceType: input.serviceType || 'surface',
          trackingNumber: trackingRes.trackingNumber,
          trackingUrl: trackingRes.trackingUrl,
          estimatedDeliveryAt: trackingRes.estimatedDeliveryAt,
          shippingCost: 0,
          weightGrams: 500,
          dimensionsCm: { length: 20, width: 15, height: 10 },
          maxDeliveryAttempts: 3,
          providerShipmentId: trackingRes.providerShipmentId,
          providerOrderId: trackingRes.providerOrderId,
          notes: `Replacement shipment for ${existing.returnNumber}`,
          metadata: { returnRequestId: existing.id, isReplacement: true },
        });
        replacementShipmentId = shipment.id;
      } catch {
        // Replacement shipment creation is best-effort if forward shipment already occupies all order_items;
        // replacement stock deduction and return tracking still proceed atomically in processReturnStepAtomically.
      }
    }

    const stepResult = await returnRepository.processReturnStepAtomically({
      returnId: existing.id,
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      reverseCourierName: input.reverseCourierName?.trim(),
      reverseTrackingNumber: input.reverseTrackingNumber?.trim(),
      inspectionCondition: input.inspectionCondition,
      inspectionNotes: input.inspectionNotes?.trim(),
      replacementShipmentId,
      replacementNotes: input.replacementNotes?.trim(),
      notes: input.notes?.trim(),
    });

    let refundResult: Record<string, unknown> | null = null;

    if (
      input.action === 'inspect' &&
      input.triggerRefundOnInspect !== false &&
      existing.resolutionType === 'refund' &&
      processOrderRefund
    ) {
      refundResult = await triggerReturnOrderRefund(
        existing,
        input,
        Boolean(stepResult.restockEligible),
        `inspected (${input.inspectionCondition})`,
      );
    }

    if (input.action === 'dispatch_replacement') {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.REPLACEMENT_DISPATCHED, {
          returnId: existing.id,
          returnNumber: existing.returnNumber,
          orderId: existing.orderId,
          orderNumber: existing.orderNumber || existing.orderId,
          customerId: existing.customerId,
          replacementNotes: input.replacementNotes?.trim(),
          replacementShipmentId: replacementShipmentId || null,
        }),
      );
    }

    const updated = await returnRepository.findById(existing.id);
    if (!updated) {
      throw new NotFoundError(`Return request ${existing.id} not found after update.`);
    }

    return {
      ...updated,
      refundResult,
    };
  };
};
