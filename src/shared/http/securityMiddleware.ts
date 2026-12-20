import crypto from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { config } from '../../config/env.config.js';
import { isOriginAllowed } from '../../config/cors.js';
import { logger } from '../logger/Logger.js';

export const CSRF_COOKIE_NAME = 'dm_csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const CSRF_EXEMPT_PATH_PREFIXES = [
  '/api/payments/webhook',
  '/api/shipments/webhook',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/auth/verify-email/confirm',
];

export const createHelmetMiddleware = (): RequestHandler =>
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
    hsts:
      config.NODE_ENV === 'production'
        ? { maxAge: 31536000, includeSubDomains: true, preload: true }
        : false,
  });

const noopLimiter: RequestHandler = (_req, _res, next) => next();

export const createApiStandardLimiter = (): RequestHandler => {
  if (!config.RATE_LIMIT_ENABLED) return noopLimiter;
  return rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Too many requests. Please slow down and try again shortly.' },
  });
};

export const createAuthStrictLimiter = (): RequestHandler => {
  if (!config.RATE_LIMIT_ENABLED) return noopLimiter;
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Too many authentication attempts. Please wait 15 minutes and try again.' },
  });
};

export const createSensitiveActionLimiter = (): RequestHandler => {
  if (!config.RATE_LIMIT_ENABLED) return noopLimiter;
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Rate limit exceeded for sensitive action. Please try again later.' },
  });
};

export const authStrictLimiter = createAuthStrictLimiter();
export const sensitiveActionLimiter = createSensitiveActionLimiter();

export const getCsrfCookieOptions = () => {
  const isProd = config.NODE_ENV === 'production';
  const sameSite = isProd ? config.COOKIE_SAME_SITE : 'lax';
  const secure = isProd || sameSite === 'none';
  return {
    httpOnly: false,
    secure,
    sameSite,
    path: '/',
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  } as const;
};

export const issueCsrfTokenCookie = (res: Response, existingToken?: string): string => {
  const token =
    typeof existingToken === 'string' && existingToken.trim().length >= 32
      ? existingToken.trim()
      : crypto.randomBytes(32).toString('hex');
  res.cookie(CSRF_COOKIE_NAME, token, getCsrfCookieOptions());
  return token;
};

const safeTimingEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

export const csrfProtection: RequestHandler = (req: Request, res: Response, next: NextFunction): void => {
  if (!config.CSRF_PROTECTION_ENABLED) {
    next();
    return;
  }

  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const fullPath = `${req.baseUrl || ''}${req.path || ''}`;
  if (CSRF_EXEMPT_PATH_PREFIXES.some((prefix) => fullPath.startsWith(prefix))) {
    next();
    return;
  }

  const hasAuthCookies = Boolean(
    req.cookies?.dm_access_token || req.cookies?.dm_refresh_token || req.cookies?.token,
  );
  const hasBearerAuth = Boolean(req.headers.authorization?.startsWith('Bearer '));

  // Pure Bearer-token API clients without cookies are not vulnerable to CSRF
  if (!hasAuthCookies && hasBearerAuth) {
    next();
    return;
  }

  // If no auth cookies are present on a public endpoint, allow
  if (!hasAuthCookies) {
    next();
    return;
  }

  const origin = req.headers.origin;
  if (
    origin &&
    !isOriginAllowed(origin, {
      allowedOrigins: config.CORS_ORIGINS,
      allowVercelPreviewOrigins: config.ALLOW_VERCEL_PREVIEW_ORIGINS,
    })
  ) {
    logger.warn('CSRF blocked disallowed Origin header', { origin, path: fullPath });
    res.status(403).json({ message: 'Forbidden: Origin not allowed' });
    return;
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers[CSRF_HEADER_NAME] as string | undefined;

  if (!cookieToken || !headerToken || !safeTimingEqual(String(cookieToken), String(headerToken))) {
    logger.warn('CSRF token validation failed', {
      path: fullPath,
      method: req.method,
      hasCookieToken: Boolean(cookieToken),
      hasHeaderToken: Boolean(headerToken),
    });
    res.status(403).json({ message: 'Invalid or missing CSRF token. Please refresh and try again.' });
    return;
  }

  next();
};
