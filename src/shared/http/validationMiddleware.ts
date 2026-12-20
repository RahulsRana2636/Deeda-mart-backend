import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { ZodError, type ZodTypeAny } from 'zod';
import { ValidationError } from '../errors/DomainErrors.js';

export interface RequestValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

const formatZodIssues = (err: ZodError): Array<{ path: string; message: string }> =>
  err.issues.map((issue) => ({
    path: issue.path.join('.') || 'root',
    message: issue.message,
  }));

export const validateRequest = (schemas: RequestValidationSchemas): RequestHandler => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.params) {
        const parsedParams = schemas.params.parse(req.params);
        req.params = parsedParams as typeof req.params;
      }
      if (schemas.query) {
        const parsedQuery = schemas.query.parse(req.query);
        Object.assign(req.query, parsedQuery);
      }
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const issues = formatZodIssues(error);
        const firstMessage = issues[0]?.message || 'Validation failed';
        next(new ValidationError(firstMessage, issues));
        return;
      }
      next(error);
    }
  };
};
