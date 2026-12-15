import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_PAYMENT_METHODS = ['upi', 'card', 'netbanking', 'wallet', 'emi', 'cod'];

export const validateInitiatePayment = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId, paymentMethod } = req.body;

  if (!orderId || typeof orderId !== 'string' || orderId.trim() === '') {
    throw new ValidationError('orderId is required in request body');
  }

  if (!UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('orderId must be a valid UUID');
  }

  if (paymentMethod !== undefined && paymentMethod !== null) {
    if (typeof paymentMethod !== 'string' || !ALLOWED_PAYMENT_METHODS.includes(paymentMethod.trim())) {
      throw new ValidationError(
        `paymentMethod must be one of: ${ALLOWED_PAYMENT_METHODS.join(', ')}`,
      );
    }
  }

  next();
};

export const validateVerifyPayment = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId, gatewayOrderId, gatewayPaymentId, signature } = req.body;

  if (!orderId || typeof orderId !== 'string' || !UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('orderId must be a valid UUID');
  }

  if (!gatewayOrderId || typeof gatewayOrderId !== 'string' || gatewayOrderId.trim() === '') {
    throw new ValidationError('gatewayOrderId is required');
  }

  if (!gatewayPaymentId || typeof gatewayPaymentId !== 'string' || gatewayPaymentId.trim() === '') {
    throw new ValidationError('gatewayPaymentId is required');
  }

  if (!signature || typeof signature !== 'string' || signature.trim() === '') {
    throw new ValidationError('signature is required');
  }

  next();
};

export const validateAbortPayment = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId, gatewayOrderId } = req.body;

  if (!orderId || typeof orderId !== 'string' || !UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('orderId must be a valid UUID');
  }

  if (gatewayOrderId !== undefined && gatewayOrderId !== null) {
    if (typeof gatewayOrderId !== 'string' || gatewayOrderId.trim() === '') {
      throw new ValidationError('gatewayOrderId must be a non-empty string');
    }
  }

  next();
};

export const validateTimeoutPayment = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId, gatewayOrderId, failureCode, failureMessage } = req.body;

  if (!orderId || typeof orderId !== 'string' || !UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('orderId must be a valid UUID');
  }

  if (gatewayOrderId !== undefined && gatewayOrderId !== null) {
    if (typeof gatewayOrderId !== 'string' || gatewayOrderId.trim() === '') {
      throw new ValidationError('gatewayOrderId must be a non-empty string');
    }
  }

  if (failureCode !== undefined && failureCode !== null && typeof failureCode !== 'string') {
    throw new ValidationError('failureCode must be a string');
  }

  if (failureMessage !== undefined && failureMessage !== null && typeof failureMessage !== 'string') {
    throw new ValidationError('failureMessage must be a string');
  }

  next();
};

export const validateProcessRefund = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId, sellerOrderId, refundAmount, reason } = req.body || {};

  if (!orderId || typeof orderId !== 'string' || !UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('orderId must be a valid UUID');
  }

  if (sellerOrderId !== undefined && sellerOrderId !== null) {
    if (typeof sellerOrderId !== 'string' || !UUID_REGEX.test(sellerOrderId.trim())) {
      throw new ValidationError('sellerOrderId must be a valid UUID');
    }
  }

  if (refundAmount !== undefined && refundAmount !== null) {
    if (typeof refundAmount !== 'number' || refundAmount <= 0) {
      throw new ValidationError('refundAmount must be a positive number');
    }
  }

  if (reason !== undefined && reason !== null && typeof reason !== 'string') {
    throw new ValidationError('reason must be a string');
  }

  next();
};

export const validateRefundId = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { refundId } = req.params;
  if (!refundId || typeof refundId !== 'string' || !UUID_REGEX.test(refundId.trim())) {
    throw new ValidationError('refundId must be a valid UUID');
  }
  next();
};

export const validateRequestCustomerRefund = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId, reason, refundAmount } = req.body || {};
  if (!orderId || typeof orderId !== 'string' || !UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('orderId must be a valid UUID');
  }
  if (!reason || typeof reason !== 'string' || reason.trim() === '') {
    throw new ValidationError('reason is required to request a refund');
  }
  if (refundAmount !== undefined && refundAmount !== null && (typeof refundAmount !== 'number' || refundAmount <= 0)) {
    throw new ValidationError('refundAmount must be a positive number');
  }
  next();
};

export const validateManualRefundResolve = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { manualPayoutReference } = req.body || {};
  if (!manualPayoutReference || typeof manualPayoutReference !== 'string' || manualPayoutReference.trim() === '') {
    throw new ValidationError('manualPayoutReference (UTR / transaction ref) is required');
  }
  next();
};
