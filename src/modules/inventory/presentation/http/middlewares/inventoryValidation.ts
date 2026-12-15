import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';
import {
  validateAdjustmentInput,
  validateBulkAdjustmentInput,
} from '../../../domain/entities/InventoryMovement.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const validateAdjustStock = (req: Request, _res: Response, next: NextFunction): void => {
  const { productId, mode, value, reason, lowStockThreshold } = req.body || {};

  if (!productId || typeof productId !== 'string' || !UUID_REGEX.test(productId.trim())) {
    throw new ValidationError('productId must be a valid UUID');
  }

  validateAdjustmentInput({
    productId: productId.trim(),
    mode,
    value,
    reason,
    lowStockThreshold,
  });

  next();
};

export const validateBulkAdjustStock = (req: Request, _res: Response, next: NextFunction): void => {
  const idempotencyKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
  const effectiveKey =
    typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim()
      : typeof req.body?.idempotencyKey === 'string'
        ? req.body.idempotencyKey.trim()
        : '';

  if (effectiveKey.length < 8) {
    throw new ValidationError('Idempotency-Key header (min 8 chars) is required for bulk stock updates');
  }

  const items = req.body?.items;
  validateBulkAdjustmentInput(items);

  for (const item of items) {
    if (!UUID_REGEX.test(String(item.productId).trim())) {
      throw new ValidationError(`Invalid productId UUID: ${item.productId}`);
    }
  }

  next();
};

export const validateReconcileRequest = (req: Request, _res: Response, next: NextFunction): void => {
  const { productId } = req.body || {};
  if (productId !== undefined && productId !== null && productId !== '') {
    if (typeof productId !== 'string' || !UUID_REGEX.test(productId.trim())) {
      throw new ValidationError('productId must be a valid UUID');
    }
  }
  next();
};
