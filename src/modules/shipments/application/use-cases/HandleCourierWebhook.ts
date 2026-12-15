import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { ShippingProviderRegistry } from '../../infrastructure/providers/ShippingProviderRegistry.js';
import type { ShipmentDTO } from '../dto/ShipmentDTO.js';
import { canTransitionShipment } from '../../domain/entities/Shipment.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface HandleCourierWebhookInput {
  provider: string;
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  parsedBody: unknown;
}

export interface HandleCourierWebhookResult {
  processed: boolean;
  isIdempotentReplay: boolean;
  shipment?: ShipmentDTO;
  message: string;
}

export interface HandleCourierWebhookDependencies {
  shipmentRepository: ShipmentRepository;
  providerRegistry: ShippingProviderRegistry;
}

export type HandleCourierWebhookUseCase = (
  input: HandleCourierWebhookInput,
) => Promise<HandleCourierWebhookResult>;

export const createHandleCourierWebhook = ({
  shipmentRepository,
  providerRegistry,
}: HandleCourierWebhookDependencies): HandleCourierWebhookUseCase => {
  return async (input: HandleCourierWebhookInput): Promise<HandleCourierWebhookResult> => {
    const provider = providerRegistry.get(input.provider);
    const parsed = await provider.verifyAndParseWebhook({
      headers: input.headers,
      rawBody: input.rawBody,
      parsedBody: input.parsedBody,
    });

    if (!parsed.signatureVerified) {
      throw new UnauthorizedError('Invalid courier webhook signature.');
    }

    const existing = await shipmentRepository.findWebhookEvent(
      parsed.provider,
      parsed.providerEventId,
    );
    if (existing && existing.processingStatus === 'processed') {
      return {
        processed: true,
        isIdempotentReplay: true,
        message: 'Webhook event already processed.',
      };
    }

    const shipment = await shipmentRepository.findByTrackingNumber(parsed.trackingNumber);
    if (!shipment) {
      await shipmentRepository.saveWebhookEvent({
        provider: parsed.provider,
        providerEventId: parsed.providerEventId,
        eventType: parsed.eventType,
        trackingNumber: parsed.trackingNumber,
        signatureVerified: parsed.signatureVerified,
        processingStatus: 'ignored',
        payload: parsed.rawPayload,
        errorMessage: `Tracking number ${parsed.trackingNumber} not found`,
      });
      throw new NotFoundError(`Shipment with tracking ${parsed.trackingNumber} not found.`);
    }

    if (shipment.status === parsed.newStatus) {
      await shipmentRepository.saveWebhookEvent({
        provider: parsed.provider,
        providerEventId: parsed.providerEventId,
        eventType: parsed.eventType,
        shipmentId: shipment.id,
        trackingNumber: parsed.trackingNumber,
        signatureVerified: parsed.signatureVerified,
        processingStatus: 'processed',
        payload: parsed.rawPayload,
      });
      return {
        processed: true,
        isIdempotentReplay: true,
        shipment,
        message: 'Shipment is already in target status.',
      };
    }

    if (!canTransitionShipment(shipment.status, parsed.newStatus)) {
      await shipmentRepository.saveWebhookEvent({
        provider: parsed.provider,
        providerEventId: parsed.providerEventId,
        eventType: parsed.eventType,
        shipmentId: shipment.id,
        trackingNumber: parsed.trackingNumber,
        signatureVerified: parsed.signatureVerified,
        processingStatus: 'failed',
        payload: parsed.rawPayload,
        errorMessage: `Invalid transition from ${shipment.status} to ${parsed.newStatus}`,
      });
      throw new ValidationError(
        `Invalid webhook transition from ${shipment.status} to ${parsed.newStatus}.`,
      );
    }

    const updated = await shipmentRepository.transitionStatusAtomically({
      shipmentId: shipment.id,
      newStatus: parsed.newStatus,
      actorId: null,
      actorType: 'webhook',
      eventCode: `WEBHOOK_${parsed.newStatus.toUpperCase()}`,
      description: parsed.description,
      location: parsed.location || shipment.currentLocation,
      failureReason: parsed.failureReason || null,
      metadata: { providerEventId: parsed.providerEventId },
    });

    await shipmentRepository.saveWebhookEvent({
      provider: parsed.provider,
      providerEventId: parsed.providerEventId,
      eventType: parsed.eventType,
      shipmentId: updated.id,
      trackingNumber: parsed.trackingNumber,
      signatureVerified: parsed.signatureVerified,
      processingStatus: 'processed',
      payload: parsed.rawPayload,
    });

    return {
      processed: true,
      isIdempotentReplay: false,
      shipment: updated,
      message: `Webhook processed: ${updated.status}`,
    };
  };
};
