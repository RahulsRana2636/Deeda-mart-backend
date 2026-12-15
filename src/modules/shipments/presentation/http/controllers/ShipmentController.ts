import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { GetCouriersUseCase } from '../../../application/use-cases/GetCouriers.js';
import type { GetShippingRatesUseCase } from '../../../application/use-cases/GetShippingRates.js';
import type { CreateShipmentUseCase } from '../../../application/use-cases/CreateShipment.js';
import type { AssignCourierUseCase } from '../../../application/use-cases/AssignCourier.js';
import type { SchedulePickupUseCase } from '../../../application/use-cases/SchedulePickup.js';
import type { GetShippingLabelUseCase, LabelFormat } from '../../../application/use-cases/GetShippingLabel.js';
import type { TrackShipmentUseCase } from '../../../application/use-cases/TrackShipment.js';
import type { UpdateShipmentStatusUseCase } from '../../../application/use-cases/UpdateShipmentStatus.js';
import type { RecordFailedDeliveryUseCase } from '../../../application/use-cases/RecordFailedDelivery.js';
import type { ConfirmDeliveryUseCase } from '../../../application/use-cases/ConfirmDelivery.js';
import type { CancelShipmentUseCase } from '../../../application/use-cases/CancelShipment.js';
import type { HandleCourierWebhookUseCase } from '../../../application/use-cases/HandleCourierWebhook.js';
import type { ListShipmentsUseCase } from '../../../application/use-cases/ListShipments.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

export interface ShipmentControllerDependencies {
  getCouriers: GetCouriersUseCase;
  getShippingRates: GetShippingRatesUseCase;
  createShipment: CreateShipmentUseCase;
  assignCourier: AssignCourierUseCase;
  schedulePickup: SchedulePickupUseCase;
  getShippingLabel: GetShippingLabelUseCase;
  trackShipment: TrackShipmentUseCase;
  updateShipmentStatus: UpdateShipmentStatusUseCase;
  recordFailedDelivery: RecordFailedDeliveryUseCase;
  confirmDelivery: ConfirmDeliveryUseCase;
  cancelShipment: CancelShipmentUseCase;
  handleCourierWebhook: HandleCourierWebhookUseCase;
  listShipments: ListShipmentsUseCase;
}

export interface ShipmentController {
  getCouriers(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getRates(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  createShipment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  assignCourier(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  schedulePickup(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getLabel(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  trackByNumber(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getByOrderId(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getSellerShipments(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateStatus(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  recordFailedDelivery(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  confirmDelivery(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  cancelShipment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  handleWebhook(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createShipmentController = (
  deps: ShipmentControllerDependencies,
): ShipmentController => {
  return {
    async getCouriers(_req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const couriers = deps.getCouriers();
        res.status(200).json({ success: true, data: couriers });
      } catch (err) {
        next(err);
      }
    },

    async getRates(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { sellerOrderId } = req.params;
        const weightGrams = req.query.weightGrams ? Number(req.query.weightGrams) : undefined;
        const provider = req.query.provider ? String(req.query.provider) : undefined;

        const quotes = await deps.getShippingRates({
          sellerOrderId,
          weightGrams,
          provider,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({ success: true, data: quotes });
      } catch (err) {
        next(err);
      }
    },

    async createShipment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const shipment = await deps.createShipment({
          ...req.body,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(201).json({
          success: true,
          message: 'Shipment created successfully',
          data: shipment,
        });
      } catch (err) {
        next(err);
      }
    },

    async assignCourier(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { shipmentId } = req.params;
        const { courierCode, serviceType } = req.body;

        const updated = await deps.assignCourier({
          shipmentId,
          courierCode,
          serviceType,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({
          success: true,
          message: 'Courier assigned successfully',
          data: updated,
        });
      } catch (err) {
        next(err);
      }
    },

    async schedulePickup(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { shipmentId } = req.params;
        const { pickupDate, pickupSlot } = req.body || {};

        const updated = await deps.schedulePickup({
          shipmentId,
          pickupDate,
          pickupSlot,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({
          success: true,
          message: 'Pickup scheduled successfully',
          data: updated,
        });
      } catch (err) {
        next(err);
      }
    },

    async getLabel(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { shipmentId } = req.params;
        const format = (req.query.format ? String(req.query.format).toLowerCase() : 'pdf') as LabelFormat;

        const result = await deps.getShippingLabel({
          shipmentId,
          format,
          userId: req.user.id,
          userRole: req.user.role,
        });

        if (format === 'json') {
          res.status(200).json({ success: true, data: result.shipment });
          return;
        }
        if (format === 'html' && result.htmlContent) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.status(200).send(result.htmlContent);
          return;
        }

        const fileName = `Label-${result.shipment.trackingNumber}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.status(200).send(result.pdfBuffer);
      } catch (err) {
        next(err);
      }
    },

    async trackByNumber(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const { trackingNumber } = req.params;
        const tracking = await deps.trackShipment({
          trackingNumber,
          requestingUser: req.user ? { id: req.user.id, role: req.user.role } : null,
        });

        res.status(200).json({ success: true, data: tracking });
      } catch (err) {
        next(err);
      }
    },

    async getByOrderId(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { orderId } = req.params;
        const shipments = await deps.listShipments.getByOrderId({
          orderId,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({ success: true, data: shipments });
      } catch (err) {
        next(err);
      }
    },

    async getSellerShipments(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { page, limit, status, courierCode, search } = req.query;
        const result = await deps.listShipments.getForSellerOrAdmin({
          userId: req.user.id,
          userRole: req.user.role,
          page: page ? Number(page) : undefined,
          limit: limit ? Number(limit) : undefined,
          status: status ? String(status) : undefined,
          courierCode: courierCode ? String(courierCode) : undefined,
          search: search ? String(search) : undefined,
        });

        res.status(200).json({
          success: true,
          data: result.shipments,
          pagination: {
            total: result.total,
            page: result.page,
            limit: result.limit,
            totalPages: result.totalPages,
          },
        });
      } catch (err) {
        next(err);
      }
    },

    async updateStatus(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { shipmentId } = req.params;
        const { status, location, description } = req.body;

        const updated = await deps.updateShipmentStatus({
          shipmentId,
          newStatus: status,
          location,
          description,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({
          success: true,
          message: `Shipment status updated to ${updated.status}`,
          data: updated,
        });
      } catch (err) {
        next(err);
      }
    },

    async recordFailedDelivery(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { shipmentId } = req.params;
        const { reasonCode, reasonDetails, location, nextRetryAt } = req.body;

        const updated = await deps.recordFailedDelivery({
          shipmentId,
          reasonCode,
          reasonDetails,
          location,
          nextRetryAt,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({
          success: true,
          message:
            updated.status === 'rto_initiated'
              ? 'Max delivery attempts reached; RTO initiated'
              : 'Failed delivery attempt recorded',
          data: updated,
        });
      } catch (err) {
        next(err);
      }
    },

    async confirmDelivery(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { shipmentId } = req.params;
        const { receiverName, notes, location, podImageDataUri, podFileName } = req.body;

        const updated = await deps.confirmDelivery({
          shipmentId,
          receiverName,
          notes,
          location,
          podImageDataUri,
          podFileName,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({
          success: true,
          message: 'Delivery confirmed successfully',
          data: updated,
        });
      } catch (err) {
        next(err);
      }
    },

    async cancelShipment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user?.id) throw new UnauthorizedError('Authentication required.');
        const { shipmentId } = req.params;
        const { reason } = req.body || {};

        const updated = await deps.cancelShipment({
          shipmentId,
          reason,
          userId: req.user.id,
          userRole: req.user.role,
        });

        res.status(200).json({
          success: true,
          message: 'Shipment cancelled successfully',
          data: updated,
        });
      } catch (err) {
        next(err);
      }
    },

    async handleWebhook(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const { provider } = req.params;
        const rawBody = (req as any).rawBody
          ? Buffer.isBuffer((req as any).rawBody)
            ? (req as any).rawBody.toString('utf8')
            : String((req as any).rawBody)
          : JSON.stringify(req.body || {});

        const result = await deps.handleCourierWebhook({
          provider,
          headers: req.headers,
          rawBody,
          parsedBody: req.body,
        });

        res.status(200).json({
          success: true,
          ...result,
        });
      } catch (err) {
        next(err);
      }
    },
  };
};
