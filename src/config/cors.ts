import type { CorsOptions } from 'cors';
import { logger } from '../shared/logger/Logger.js';

export interface CorsPolicyConfig {
  allowedOrigins: string[];
  allowVercelPreviewOrigins?: boolean;
}

export type CorsOriginCallback = (err: Error | null, allow?: boolean) => void;

const normalizeOrigin = (origin: string): string => origin.trim().replace(/\/+$/, '');

const isVercelPreviewOrigin = (origin: string): boolean => {
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.endsWith('.vercel.app') &&
      parsed.hostname.length > '.vercel.app'.length
    );
  } catch {
    return false;
  }
};

export const isOriginAllowed = (
  origin: string | undefined,
  policy: CorsPolicyConfig,
): boolean => {
  // Allow non-browser requests (server-to-server webhooks, health probes, curl)
  if (!origin) return true;

  const normalizedIncoming = normalizeOrigin(origin);
  const allowedSet = new Set(policy.allowedOrigins.map(normalizeOrigin).filter(Boolean));

  if (allowedSet.has(normalizedIncoming)) {
    return true;
  }

  if (policy.allowVercelPreviewOrigins && isVercelPreviewOrigin(normalizedIncoming)) {
    return true;
  }

  return false;
};

export const createCorsOriginValidator = (policy: CorsPolicyConfig) => {
  return (origin: string | undefined, callback: CorsOriginCallback): void => {
    if (isOriginAllowed(origin, policy)) {
      callback(null, true);
      return;
    }

    logger.warn('Blocked CORS request from disallowed origin', {
      origin,
      allowedOrigins: policy.allowedOrigins,
      allowVercelPreviewOrigins: Boolean(policy.allowVercelPreviewOrigins),
    });
    callback(new Error(`CORS policy does not allow origin: ${origin}`));
  };
};

export const createCorsOptions = (policy: CorsPolicyConfig): CorsOptions => ({
  origin: createCorsOriginValidator(policy),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Idempotency-Key',
    'X-Requested-With',
    'X-Search-Session',
    'X-CSRF-Token',
    'Accept',
  ],
  exposedHeaders: ['Content-Disposition'],
  optionsSuccessStatus: 204,
});
