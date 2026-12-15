import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import { tokenService } from '../../../../../infrastructure/auth/TokenService.js';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';
import { isValidCourierCode, isValidServiceType } from '../../../domain/entities/Shipment.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_SCAN_STATUSES = [
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'rto_initiated',
  'rto_delivered',
];
const ALLOWED_LABEL_FORMATS = ['pdf', 'html', 'json'];

export const optionalAuthenticate = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const token =
    req.cookies?.token ||
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.substring(7)
      : undefined);

  if (token) {
    try {
      req.user = tokenService.verifyToken(token);
    } catch {
      // Ignore invalid/expired token for public tracking endpoint; treat as unauthenticated
    }
  }
  next();
};

export const validateShipmentId = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { shipmentId } = req.params;
  if (!shipmentId || !UUID_REGEX.test(shipmentId)) {
    throw new ValidationError('Invalid shipmentId format. Expected a valid UUID.');
  }
  next();
};

export const validateSellerOrderIdParam = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { sellerOrderId } = req.params;
  if (!sellerOrderId || !UUID_REGEX.test(sellerOrderId)) {
    throw new ValidationError('Invalid sellerOrderId format. Expected a valid UUID.');
  }
  next();
};

export const validateOrderIdParam = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId } = req.params;
  if (!orderId || !UUID_REGEX.test(orderId)) {
    throw new ValidationError('Invalid orderId format. Expected a valid UUID.');
  }
  next();
};

export const validateCreateShipment = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { sellerOrderId, courierCode, serviceType, weightGrams, dimensionsCm, items } = req.body || {};

  if (!sellerOrderId || typeof sellerOrderId !== 'string' || !UUID_REGEX.test(sellerOrderId.trim())) {
    throw new ValidationError('sellerOrderId must be a valid UUID.');
  }
  if (courierCode !== undefined && courierCode !== null) {
    if (typeof courierCode !== 'string' || !isValidCourierCode(courierCode.trim().toLowerCase())) {
      throw new ValidationError('Invalid courierCode.');
    }
  }
  if (serviceType !== undefined && serviceType !== null) {
    if (typeof serviceType !== 'string' || !isValidServiceType(serviceType.trim().toLowerCase())) {
      throw new ValidationError('serviceType must be surface, express, or same_day.');
    }
  }
  if (weightGrams !== undefined && weightGrams !== null) {
    const w = Number(weightGrams);
    if (!Number.isFinite(w) || w <= 0) {
      throw new ValidationError('weightGrams must be a positive number.');
    }
  }
  if (dimensionsCm !== undefined && dimensionsCm !== null) {
    for (const key of ['length', 'width', 'height'] as const) {
      if (dimensionsCm[key] !== undefined && dimensionsCm[key] !== null) {
        const val = Number(dimensionsCm[key]);
        if (!Number.isFinite(val) || val <= 0) {
          throw new ValidationError(`dimensionsCm.${key} must be a positive number.`);
        }
      }
    }
  }
  if (items !== undefined && items !== null) {
    if (!Array.isArray(items)) {
      throw new ValidationError('items must be an array of { orderItemId, quantity }.');
    }
    for (const item of items) {
      if (!item?.orderItemId || !UUID_REGEX.test(String(item.orderItemId))) {
        throw new ValidationError('Each item must contain a valid orderItemId UUID.');
      }
      if (!Number.isInteger(Number(item.quantity)) || Number(item.quantity) <= 0) {
        throw new ValidationError('Each item quantity must be a positive integer.');
      }
    }
  }
  next();
};

export const validateAssignCourier = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { courierCode, serviceType } = req.body || {};
  if (!courierCode || typeof courierCode !== 'string' || !isValidCourierCode(courierCode.trim().toLowerCase())) {
    throw new ValidationError('A valid courierCode is required.');
  }
  if (serviceType !== undefined && serviceType !== null) {
    if (typeof serviceType !== 'string' || !isValidServiceType(serviceType.trim().toLowerCase())) {
      throw new ValidationError('serviceType must be surface, express, or same_day.');
    }
  }
  next();
};

export const validateUpdateShipmentStatus = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { status } = req.body || {};
  if (!status || typeof status !== 'string' || !ALLOWED_SCAN_STATUSES.includes(status.trim())) {
    throw new ValidationError(
      `status must be one of: ${ALLOWED_SCAN_STATUSES.join(', ')}`,
    );
  }
  next();
};

export const validateRecordFailedDelivery = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { reasonCode } = req.body || {};
  if (!reasonCode || typeof reasonCode !== 'string' || reasonCode.trim() === '') {
    throw new ValidationError('reasonCode is required when recording a failed delivery attempt.');
  }
  next();
};

export const validateConfirmDelivery = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  const { receiverName } = req.body || {};
  if (!receiverName || typeof receiverName !== 'string' || receiverName.trim() === '') {
    throw new ValidationError('receiverName is required to confirm delivery.');
  }
  next();
};

export const validateLabelQuery = (
  req: RequestWithUser,
  _res: Response,
  next: NextFunction,
): void => {
  if (req.query.format !== undefined) {
    const fmt = String(req.query.format).trim().toLowerCase();
    if (!ALLOWED_LABEL_FORMATS.includes(fmt)) {
      throw new ValidationError(`format must be one of: ${ALLOWED_LABEL_FORMATS.join(', ')}`);
    }
  }
  next();
};
