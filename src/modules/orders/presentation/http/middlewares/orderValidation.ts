import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_PAYMENT_METHODS = ['cod', 'upi', 'card', 'netbanking', 'wallet', 'emi'];
const ALLOWED_PAYMENT_STATUSES = ['unpaid', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded'];
const ALLOWED_INVOICE_FORMATS = ['pdf', 'html', 'json'];

export const validateCreateOrder = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const idempotencyKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];

  if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.trim() === '') {
    throw new ValidationError('Idempotency-Key header is required');
  }

  if (idempotencyKey.trim().length < 8) {
    throw new ValidationError('Idempotency-Key must be at least 8 characters long');
  }

  const { shippingAddressId, paymentMethod, couponCode, loyaltyPoints } = req.body;

  if (!shippingAddressId || typeof shippingAddressId !== 'string' || shippingAddressId.trim() === '') {
    throw new ValidationError('shippingAddressId is required in request body');
  }

  if (!UUID_REGEX.test(shippingAddressId.trim())) {
    throw new ValidationError('shippingAddressId must be a valid UUID');
  }

  if (paymentMethod !== undefined && paymentMethod !== null) {
    if (typeof paymentMethod !== 'string' || !ALLOWED_PAYMENT_METHODS.includes(paymentMethod.trim().toLowerCase())) {
      throw new ValidationError(
        `paymentMethod must be one of: ${ALLOWED_PAYMENT_METHODS.join(', ')}`,
      );
    }
  }

  if (couponCode !== undefined && couponCode !== null && String(couponCode).trim() !== '') {
    if (typeof couponCode !== 'string' || !/^[A-Z0-9_-]{3,32}$/i.test(couponCode.trim())) {
      throw new ValidationError('couponCode must be 3-32 alphanumeric, underscore, or hyphen characters');
    }
  }

  if (loyaltyPoints !== undefined && loyaltyPoints !== null) {
    const pts = Number(loyaltyPoints);
    if (!Number.isInteger(pts) || pts <= 0) {
      throw new ValidationError('loyaltyPoints must be a positive integer');
    }
  }

  next();
};

export const validateOrderId = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { orderId } = req.params;

  if (!orderId || typeof orderId !== 'string' || orderId.trim() === '') {
    throw new ValidationError('orderId parameter is required');
  }

  if (!UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('orderId must be a valid UUID');
  }

  next();
};

export const validateSellerOrderId = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { sellerOrderId } = req.params;

  if (!sellerOrderId || typeof sellerOrderId !== 'string' || sellerOrderId.trim() === '') {
    throw new ValidationError('sellerOrderId parameter is required');
  }

  if (!UUID_REGEX.test(sellerOrderId.trim())) {
    throw new ValidationError('sellerOrderId must be a valid UUID');
  }

  next();
};

export const validateGetOrdersQuery = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { page, limit, sort, startDate, endDate, search, paymentStatus } = req.query;

  if (page !== undefined && isNaN(Number(page))) {
    throw new ValidationError('page query parameter must be a number');
  }

  if (limit !== undefined && isNaN(Number(limit))) {
    throw new ValidationError('limit query parameter must be a number');
  }

  if (sort !== undefined && sort !== 'asc' && sort !== 'desc') {
    throw new ValidationError("sort query parameter must be 'asc' or 'desc'");
  }

  if (paymentStatus !== undefined && String(paymentStatus).trim() !== '') {
    if (!ALLOWED_PAYMENT_STATUSES.includes(String(paymentStatus).trim().toLowerCase())) {
      throw new ValidationError(
        `paymentStatus query parameter must be one of: ${ALLOWED_PAYMENT_STATUSES.join(', ')}`,
      );
    }
  }

  if (startDate !== undefined && isNaN(Date.parse(String(startDate)))) {
    throw new ValidationError('startDate query parameter must be a valid date string');
  }

  if (endDate !== undefined && isNaN(Date.parse(String(endDate)))) {
    throw new ValidationError('endDate query parameter must be a valid date string');
  }

  if (search !== undefined && String(search).length > 100) {
    throw new ValidationError('search query parameter must not exceed 100 characters');
  }

  next();
};

export const validateGetOrderInvoiceQuery = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { format } = req.query;

  if (format !== undefined && String(format).trim() !== '') {
    if (!ALLOWED_INVOICE_FORMATS.includes(String(format).trim().toLowerCase())) {
      throw new ValidationError(
        `format query parameter must be one of: ${ALLOWED_INVOICE_FORMATS.join(', ')}`,
      );
    }
  }

  next();
};

export const validateGetOrderStatusQuery = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { sellerOrderId } = req.query;

  if (sellerOrderId !== undefined && sellerOrderId !== '') {
    if (typeof sellerOrderId !== 'string' || !UUID_REGEX.test(sellerOrderId.trim())) {
      throw new ValidationError('sellerOrderId query parameter must be a valid UUID');
    }
  }

  next();
};

export const validateCancelOrder = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { reason } = req.body;

  if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) {
    throw new ValidationError('reason must be a string up to 500 characters');
  }

  next();
};

export const validateUpdateOrderStatus = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const { status, reason } = req.body;

  if (!status || typeof status !== 'string' || status.trim() === '') {
    throw new ValidationError('status is required in request body');
  }

  if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) {
    throw new ValidationError('reason must be a string up to 500 characters');
  }

  if (status.trim() === 'rejected' && (!reason || typeof reason !== 'string' || reason.trim() === '')) {
    throw new ValidationError('reason is required when rejecting a seller order');
  }

  next();
};
