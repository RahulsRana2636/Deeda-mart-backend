import { Request, Response, NextFunction, ErrorRequestHandler } from 'express';
import { AppError } from '../errors/AppError.js';
import { logger } from '../logger/Logger.js';

export const errorHandler: ErrorRequestHandler = (
  err: Error | AppError | any,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction
): void => {
  const isProd = process.env.NODE_ENV === 'production';

  if (err instanceof AppError) {
    logger.warn(`Operational error: ${err.message}`, {
      statusCode: err.statusCode,
      path: req.path,
      method: req.method,
      details: err.details,
    });

    res.status(err.statusCode).json({
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
      ...(!isProd ? { stack: err.stack } : {}),
    });
    return;
  }

  // Unhandled / system errors
  logger.error(`Unhandled exception on ${req.method} ${req.path}: ${err?.message || err}`, err);

  const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
  const message =
    isProd && status >= 500
      ? 'An internal server error occurred. Please try again later.'
      : err?.message || 'Internal server error';

  res.status(status).json({
    message,
    error: message,
    ...(!isProd ? { stack: err?.stack } : {}),
  });
};
