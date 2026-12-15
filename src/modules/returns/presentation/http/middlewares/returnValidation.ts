import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';
import { RETURN_REASON_CODES, RETURN_INSPECTION_CONDITIONS } from '../../../domain/entities/ReturnRequest.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const validateReturnId = (req: Request, _res: Response, next: NextFunction): void => {
  const { returnId } = req.params;
  if (!returnId || typeof returnId !== 'string' || !UUID_REGEX.test(returnId.trim())) {
    throw new ValidationError('Valid returnId UUID is required');
  }
  next();
};

export const validateCreateReturn = (req: Request, _res: Response, next: NextFunction): void => {
  const { orderId, sellerOrderId, reasonCode, resolutionType, items } = req.body || {};
  if (!orderId || typeof orderId !== 'string' || !UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('Valid orderId UUID is required');
  }
  if (!sellerOrderId || typeof sellerOrderId !== 'string' || !UUID_REGEX.test(sellerOrderId.trim())) {
    throw new ValidationError('Valid sellerOrderId UUID is required');
  }
  if (!reasonCode || !RETURN_REASON_CODES.includes(reasonCode)) {
    throw new ValidationError(`reasonCode must be one of: ${RETURN_REASON_CODES.join(', ')}`);
  }
  if (resolutionType && !['refund', 'replacement', 'exchange'].includes(resolutionType)) {
    throw new ValidationError('resolutionType must be refund, replacement, or exchange');
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new ValidationError('items array with at least one item is required');
  }
  for (const item of items) {
    if (!item?.orderItemId || !UUID_REGEX.test(String(item.orderItemId).trim())) {
      throw new ValidationError('Each item must have a valid orderItemId UUID');
    }
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new ValidationError('Each item quantity must be a positive integer');
    }
  }
  next();
};

export const validateReviewReturn = (req: Request, _res: Response, next: NextFunction): void => {
  const { decision, rejectionReason, overrideReason } = req.body || {};
  if (!['approved', 'rejected', 'under_review', 'overridden_approved'].includes(decision)) {
    throw new ValidationError('decision must be approved, rejected, under_review, or overridden_approved');
  }
  if (decision === 'rejected' && (!rejectionReason || String(rejectionReason).trim() === '')) {
    throw new ValidationError('rejectionReason is required when rejecting a return request');
  }
  if (decision === 'overridden_approved' && (!overrideReason || String(overrideReason).trim() === '')) {
    throw new ValidationError('overrideReason is required when overriding a return decision');
  }
  next();
};

export const validateProcessReturnStep = (req: Request, _res: Response, next: NextFunction): void => {
  const { action, inspectionCondition } = req.body || {};
  const allowedActions = [
    'cancel_by_customer',
    'schedule_pickup',
    'mark_in_transit',
    'mark_received',
    'inspect',
    'dispatch_replacement',
    'complete_replacement',
    'complete_refund',
  ];
  if (!action || !allowedActions.includes(action)) {
    throw new ValidationError(`action must be one of: ${allowedActions.join(', ')}`);
  }
  if (action === 'inspect' && (!inspectionCondition || !RETURN_INSPECTION_CONDITIONS.includes(inspectionCondition))) {
    throw new ValidationError(`inspectionCondition must be one of: ${RETURN_INSPECTION_CONDITIONS.join(', ')}`);
  }
  next();
};
