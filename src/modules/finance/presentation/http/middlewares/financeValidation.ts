import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const validateUuidParam = (paramName: string) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    const val = String(req.params[paramName] || '').trim();
    if (!val || !UUID_REGEX.test(val)) {
      throw new ValidationError(`${paramName} must be a valid UUID.`);
    }
    next();
  };

export const validateCreatePayoutAccount = (req: Request, _res: Response, next: NextFunction): void => {
  const { shopId, accountType, accountHolderName } = req.body || {};
  if (!shopId || typeof shopId !== 'string' || !UUID_REGEX.test(shopId.trim())) {
    throw new ValidationError('shopId must be a valid UUID.');
  }
  if (!accountType || !['bank_account', 'upi'].includes(String(accountType))) {
    throw new ValidationError('accountType must be bank_account or upi.');
  }
  if (!accountHolderName || typeof accountHolderName !== 'string' || accountHolderName.trim().length < 2) {
    throw new ValidationError('accountHolderName is required.');
  }
  next();
};

export const validateRequestSettlement = (req: Request, _res: Response, next: NextFunction): void => {
  const { shopId, payoutAccountId, requestedAmount } = req.body || {};
  if (!shopId || typeof shopId !== 'string' || !UUID_REGEX.test(shopId.trim())) {
    throw new ValidationError('shopId must be a valid UUID.');
  }
  if (payoutAccountId !== undefined && payoutAccountId !== null && String(payoutAccountId).trim() !== '') {
    if (!UUID_REGEX.test(String(payoutAccountId).trim())) {
      throw new ValidationError('payoutAccountId must be a valid UUID.');
    }
  }
  if (requestedAmount !== undefined && (Number.isNaN(Number(requestedAmount)) || Number(requestedAmount) <= 0)) {
    throw new ValidationError('requestedAmount must be greater than zero.');
  }
  next();
};

export const validateReviewSettlement = (req: Request, _res: Response, next: NextFunction): void => {
  const { decision, reason, approvedAmount } = req.body || {};
  if (!decision || !['under_review', 'approved', 'rejected'].includes(String(decision))) {
    throw new ValidationError('decision must be under_review, approved, or rejected.');
  }
  if (decision === 'rejected' && (!reason || typeof reason !== 'string' || !reason.trim())) {
    throw new ValidationError('reason is required when rejecting a settlement.');
  }
  if (approvedAmount !== undefined && (Number.isNaN(Number(approvedAmount)) || Number(approvedAmount) <= 0)) {
    throw new ValidationError('approvedAmount must be greater than zero.');
  }
  next();
};

export const validateCompletePayout = (req: Request, _res: Response, next: NextFunction): void => {
  const { payoutReference } = req.body || {};
  if (!payoutReference || typeof payoutReference !== 'string' || !payoutReference.trim()) {
    throw new ValidationError('payoutReference (UTR / transaction ID) is required.');
  }
  next();
};

export const validateAdjustBalance = (req: Request, _res: Response, next: NextFunction): void => {
  const { entryType, amount, reason } = req.body || {};
  if (entryType && !['manual_adjustment', 'refund_adjustment'].includes(String(entryType))) {
    throw new ValidationError('entryType must be manual_adjustment or refund_adjustment.');
  }
  if (amount === undefined || Number.isNaN(Number(amount)) || Number(amount) === 0) {
    throw new ValidationError('amount must be a non-zero number.');
  }
  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    throw new ValidationError('reason is required.');
  }
  next();
};

export const validateCommissionUpdate = (req: Request, _res: Response, next: NextFunction): void => {
  const { newRateBps, reason } = req.body || {};
  const bps = Number(newRateBps);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw new ValidationError('newRateBps must be an integer between 0 and 10000.');
  }
  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    throw new ValidationError('reason is required.');
  }
  next();
};
