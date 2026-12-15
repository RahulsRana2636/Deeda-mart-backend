import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';
import { DISPUTE_CATEGORIES, DISPUTE_OUTCOMES } from '../../../domain/entities/Dispute.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const validateDisputeId = (req: Request, _res: Response, next: NextFunction): void => {
  const { disputeId } = req.params;
  if (!disputeId || typeof disputeId !== 'string' || !UUID_REGEX.test(disputeId.trim())) {
    throw new ValidationError('Valid disputeId UUID is required');
  }
  next();
};

export const validateCreateDispute = (req: Request, _res: Response, next: NextFunction): void => {
  const { orderId, category, title, description } = req.body || {};
  if (!orderId || typeof orderId !== 'string' || !UUID_REGEX.test(orderId.trim())) {
    throw new ValidationError('Valid orderId UUID is required');
  }
  if (!category || !DISPUTE_CATEGORIES.includes(category)) {
    throw new ValidationError(`category must be one of: ${DISPUTE_CATEGORIES.join(', ')}`);
  }
  if (!title || String(title).trim().length < 4) {
    throw new ValidationError('title (minimum 4 characters) is required');
  }
  if (!description || String(description).trim().length < 10) {
    throw new ValidationError('description (minimum 10 characters) is required');
  }
  next();
};

export const validateDisputeMessage = (req: Request, _res: Response, next: NextFunction): void => {
  const { message } = req.body || {};
  if (!message || String(message).trim().length === 0) {
    throw new ValidationError('message text is required');
  }
  next();
};

export const validateResolveDispute = (req: Request, _res: Response, next: NextFunction): void => {
  const { outcome, resolutionNotes } = req.body || {};
  if (!outcome || !DISPUTE_OUTCOMES.includes(outcome)) {
    throw new ValidationError(`outcome must be one of: ${DISPUTE_OUTCOMES.join(', ')}`);
  }
  if (!resolutionNotes || String(resolutionNotes).trim() === '') {
    throw new ValidationError('resolutionNotes is required');
  }
  next();
};
