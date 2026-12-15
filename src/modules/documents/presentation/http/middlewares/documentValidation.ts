import type { Request, Response, NextFunction } from 'express';
import { ValidationError } from '../../../../../shared/errors/DomainErrors.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const validateUuidParam = (paramName: string) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const raw = req.params[paramName];
    const val = Array.isArray(raw) ? raw[0] : raw;
    if (!val || !UUID_REGEX.test(val.trim())) {
      next(new ValidationError(`Invalid ${paramName} UUID format`));
      return;
    }
    next();
  };
};

export const validateDownloadFormat = (req: Request, _res: Response, next: NextFunction): void => {
  const format = req.query.format;
  if (format !== undefined && !['pdf', 'html', 'json'].includes(String(format).toLowerCase())) {
    next(new ValidationError('format must be one of: pdf, html, json'));
    return;
  }
  next();
};

export const validateIssueSellerInvoice = (req: Request, _res: Response, next: NextFunction): void => {
  const { sellerOrderId } = req.body || {};
  if (!sellerOrderId || !UUID_REGEX.test(String(sellerOrderId).trim())) {
    next(new ValidationError('Valid sellerOrderId UUID is required'));
    return;
  }
  next();
};
