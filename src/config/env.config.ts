import 'dotenv/config';

export type CookieSameSite = 'lax' | 'strict' | 'none';

export interface EnvConfig {
  PORT: number;
  FRONTEND_URL: string;
  CORS_ORIGINS: string[];
  ALLOW_VERCEL_PREVIEW_ORIGINS: boolean;
  COOKIE_SAME_SITE: CookieSameSite;
  JWT_SECRET: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  NODE_ENV: string;
  RAZORPAY_KEY_ID: string;
  RAZORPAY_KEY_SECRET: string;
  RAZORPAY_WEBHOOK_SECRET: string;
  EMAIL_ENABLED: boolean;
  RESEND_API_KEY: string;
  EMAIL_FROM_NAME: string;
  EMAIL_FROM_ADDRESS: string;
  ADMIN_ALERT_EMAILS: string[];
  EMAIL_MAX_RETRIES: number;
  EMAIL_RETRY_POLL_MS: number;
  NOTIFICATION_OUTBOX_POLL_MS: number;
  NOTIFICATION_MAX_RETRIES: number;
  LOW_STOCK_THRESHOLD: number;
  INVENTORY_RESERVATION_TTL_SECONDS: number;
  INVENTORY_EXPIRY_POLL_MS: number;
  SHIPPING_PROVIDER: string;
  SHIPPING_WEBHOOK_SECRET: string;
  MAX_DELIVERY_ATTEMPTS: number;
  CLOUDINARY_CLOUD_NAME: string;
  CLOUDINARY_API_KEY: string;
  CLOUDINARY_API_SECRET: string;
  CLOUDINARY_BASE_FOLDER: string;
  MOCK_MEDIA_FALLBACK: boolean;
  DEFAULT_PLATFORM_COMMISSION_BPS: number;
  DEFAULT_RETURN_WINDOW_DAYS: number;
  MAX_RETURN_EVIDENCE_IMAGES: number;
  MAX_REVIEW_IMAGES: number;
  AUTO_FLAG_REVIEW_REPORT_THRESHOLD: number;
  PLATFORM_LEGAL_NAME: string;
  PLATFORM_GSTIN: string;
  PLATFORM_PAN: string;
  PLATFORM_STATE: string;
  PLATFORM_STATE_CODE: string;
  PLATFORM_REGISTERED_ADDRESS: string;
  BACKEND_PUBLIC_URL: string;
  DOCUMENT_LINK_SECRET: string;
  DOCUMENT_LINK_TTL_HOURS: number;
  DOCUMENT_ATTACH_PDF_EMAIL: boolean;
  SMS_ENABLED: boolean;
  SMS_PROVIDER: string;
  TWILIO_ACCOUNT_SID: string;
  TWILIO_AUTH_TOKEN: string;
  TWILIO_FROM_NUMBER: string;
  WHATSAPP_ENABLED: boolean;
  SUPPORT_EMAIL_ADDRESS: string;
  ACCESS_TOKEN_TTL: string;
  REFRESH_TOKEN_TTL_DAYS: number;
  EMAIL_VERIFICATION_TTL_HOURS: number;
  PASSWORD_RESET_TTL_MINUTES: number;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_CALLBACK_URL: string;
  CSRF_PROTECTION_ENABLED: boolean;
  RATE_LIMIT_ENABLED: boolean;
  TRUST_PROXY_HOPS: number;
}

const parseBoolean = (val: string | undefined, fallback: boolean): boolean => {
  if (val === undefined || val.trim() === '') return fallback;
  const normalized = val.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return fallback;
};

const parseIntWithFallback = (val: string | undefined, fallback: number): number => {
  if (!val || val.trim() === '') return fallback;
  const parsed = parseInt(val, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const parseCommaList = (val: string | undefined): string[] => {
  if (!val) return [];
  return Array.from(
    new Set(
      val
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
};

const normalizeUrl = (val: string): string => val.trim().replace(/\/+$/, '');

const parseCookieSameSite = (
  val: string | undefined,
  fallback: CookieSameSite,
): CookieSameSite => {
  const normalized = val?.trim().toLowerCase();
  if (normalized === 'lax' || normalized === 'strict' || normalized === 'none') {
    return normalized;
  }
  return fallback;
};

const getEnv = (): EnvConfig => {
  const nodeEnv = (process.env.NODE_ENV || 'development').trim();
  const isProd = nodeEnv === 'production';
  const port = parseInt(process.env.PORT || '5000', 10);

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;
  const jwtSecret = process.env.JWT_SECRET;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required environment variables.');
  }

  if (!jwtSecret) {
    throw new Error('JWT_SECRET is a required environment variable.');
  }

  const configuredOrigins = parseCommaList(process.env.CORS_ORIGINS).map(normalizeUrl);
  const rawFrontendUrl = process.env.FRONTEND_URL ? normalizeUrl(process.env.FRONTEND_URL) : '';
  const frontendUrl =
    rawFrontendUrl || configuredOrigins[0] || (isProd ? '' : 'http://localhost:3000');

  if (isProd && !frontendUrl) {
    throw new Error(
      'FRONTEND_URL (or CORS_ORIGINS) is required in production so CORS and email links use your deployed client URL.',
    );
  }

  const corsOrigins = Array.from(
    new Set([frontendUrl, ...configuredOrigins].filter(Boolean)),
  );

  const backendPublicUrl = normalizeUrl(
    process.env.BACKEND_PUBLIC_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      (isProd ? '' : `http://localhost:${port}`),
  );

  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  const emailEnabled = parseBoolean(process.env.EMAIL_ENABLED, Boolean(resendApiKey));

  return {
    PORT: port,
    FRONTEND_URL: frontendUrl,
    CORS_ORIGINS: corsOrigins,
    ALLOW_VERCEL_PREVIEW_ORIGINS: parseBoolean(process.env.ALLOW_VERCEL_PREVIEW_ORIGINS, false),
    COOKIE_SAME_SITE: parseCookieSameSite(
      process.env.COOKIE_SAME_SITE,
      isProd ? 'none' : 'lax',
    ),
    JWT_SECRET: jwtSecret,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: supabaseKey,
    NODE_ENV: nodeEnv,
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || '',
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || '',
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET || '',
    EMAIL_ENABLED: emailEnabled,
    RESEND_API_KEY: resendApiKey,
    EMAIL_FROM_NAME: (process.env.EMAIL_FROM_NAME || 'Deeda-Mart').trim(),
    EMAIL_FROM_ADDRESS: (process.env.EMAIL_FROM_ADDRESS || 'no-reply@colorverse.online').trim(),
    ADMIN_ALERT_EMAILS: parseCommaList(process.env.ADMIN_ALERT_EMAILS),
    EMAIL_MAX_RETRIES: Math.max(1, parseIntWithFallback(process.env.EMAIL_MAX_RETRIES, 5)),
    EMAIL_RETRY_POLL_MS: Math.max(5000, parseIntWithFallback(process.env.EMAIL_RETRY_POLL_MS, 30000)),
    NOTIFICATION_OUTBOX_POLL_MS: Math.max(5000, parseIntWithFallback(process.env.NOTIFICATION_OUTBOX_POLL_MS, 15000)),
    NOTIFICATION_MAX_RETRIES: Math.max(1, parseIntWithFallback(process.env.NOTIFICATION_MAX_RETRIES, 5)),
    LOW_STOCK_THRESHOLD: Math.max(0, parseIntWithFallback(process.env.LOW_STOCK_THRESHOLD, 5)),
    INVENTORY_RESERVATION_TTL_SECONDS: Math.max(60, parseIntWithFallback(process.env.INVENTORY_RESERVATION_TTL_SECONDS, 900)),
    INVENTORY_EXPIRY_POLL_MS: Math.max(5000, parseIntWithFallback(process.env.INVENTORY_EXPIRY_POLL_MS, 30000)),
    SHIPPING_PROVIDER: (process.env.SHIPPING_PROVIDER || 'mock').trim().toLowerCase(),
    SHIPPING_WEBHOOK_SECRET: (process.env.SHIPPING_WEBHOOK_SECRET || 'dev_shipping_webhook_secret').trim(),
    MAX_DELIVERY_ATTEMPTS: Math.max(1, parseIntWithFallback(process.env.MAX_DELIVERY_ATTEMPTS, 3)),
    CLOUDINARY_CLOUD_NAME: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
    CLOUDINARY_API_KEY: (process.env.CLOUDINARY_API_KEY || '').trim(),
    CLOUDINARY_API_SECRET: (process.env.CLOUDINARY_API_SECRET || '').trim(),
    CLOUDINARY_BASE_FOLDER: (process.env.CLOUDINARY_BASE_FOLDER || 'deeda-mart').trim(),
    MOCK_MEDIA_FALLBACK: parseBoolean(process.env.MOCK_MEDIA_FALLBACK, false),
    DEFAULT_PLATFORM_COMMISSION_BPS: Math.min(10000, Math.max(0, parseIntWithFallback(process.env.DEFAULT_PLATFORM_COMMISSION_BPS, 1000))),
    DEFAULT_RETURN_WINDOW_DAYS: Math.max(0, parseIntWithFallback(process.env.DEFAULT_RETURN_WINDOW_DAYS, 7)),
    MAX_RETURN_EVIDENCE_IMAGES: Math.min(10, Math.max(1, parseIntWithFallback(process.env.MAX_RETURN_EVIDENCE_IMAGES, 5))),
    MAX_REVIEW_IMAGES: Math.min(10, Math.max(1, parseIntWithFallback(process.env.MAX_REVIEW_IMAGES, 5))),
    AUTO_FLAG_REVIEW_REPORT_THRESHOLD: Math.max(1, parseIntWithFallback(process.env.AUTO_FLAG_REVIEW_REPORT_THRESHOLD, 3)),
    PLATFORM_LEGAL_NAME: (process.env.PLATFORM_LEGAL_NAME || 'Deeda-Mart Marketplace Pvt. Ltd.').trim(),
    PLATFORM_GSTIN: (process.env.PLATFORM_GSTIN || '').trim().toUpperCase(),
    PLATFORM_PAN: (process.env.PLATFORM_PAN || '').trim().toUpperCase(),
    PLATFORM_STATE: (process.env.PLATFORM_STATE || 'Punjab').trim(),
    PLATFORM_STATE_CODE: (process.env.PLATFORM_STATE_CODE || '03').trim(),
    PLATFORM_REGISTERED_ADDRESS: (process.env.PLATFORM_REGISTERED_ADDRESS || 'Deeda-Mart Corporate Office, SAS Nagar, Punjab - 140301').trim(),
    BACKEND_PUBLIC_URL: backendPublicUrl,
    DOCUMENT_LINK_SECRET: (process.env.DOCUMENT_LINK_SECRET || jwtSecret).trim(),
    DOCUMENT_LINK_TTL_HOURS: Math.max(1, parseIntWithFallback(process.env.DOCUMENT_LINK_TTL_HOURS, 168)),
    DOCUMENT_ATTACH_PDF_EMAIL: parseBoolean(process.env.DOCUMENT_ATTACH_PDF_EMAIL, true),
    SMS_ENABLED: parseBoolean(process.env.SMS_ENABLED, false),
    SMS_PROVIDER: (process.env.SMS_PROVIDER || 'mock').trim().toLowerCase(),
    TWILIO_ACCOUNT_SID: (process.env.TWILIO_ACCOUNT_SID || '').trim(),
    TWILIO_AUTH_TOKEN: (process.env.TWILIO_AUTH_TOKEN || '').trim(),
    TWILIO_FROM_NUMBER: (process.env.TWILIO_FROM_NUMBER || '').trim(),
    WHATSAPP_ENABLED: parseBoolean(process.env.WHATSAPP_ENABLED, false),
    SUPPORT_EMAIL_ADDRESS: (process.env.SUPPORT_EMAIL_ADDRESS || 'support@deedamart.com').trim(),
    ACCESS_TOKEN_TTL: (process.env.ACCESS_TOKEN_TTL || '15m').trim(),
    REFRESH_TOKEN_TTL_DAYS: Math.max(1, parseIntWithFallback(process.env.REFRESH_TOKEN_TTL_DAYS, 7)),
    EMAIL_VERIFICATION_TTL_HOURS: Math.max(1, parseIntWithFallback(process.env.EMAIL_VERIFICATION_TTL_HOURS, 24)),
    PASSWORD_RESET_TTL_MINUTES: Math.max(5, parseIntWithFallback(process.env.PASSWORD_RESET_TTL_MINUTES, 30)),
    GOOGLE_CLIENT_ID: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    GOOGLE_CLIENT_SECRET: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    GOOGLE_CALLBACK_URL: normalizeUrl(
      process.env.GOOGLE_CALLBACK_URL ||
        (backendPublicUrl ? `${backendPublicUrl}/api/auth/google/callback` : 'http://localhost:5000/api/auth/google/callback'),
    ),
    CSRF_PROTECTION_ENABLED: parseBoolean(process.env.CSRF_PROTECTION_ENABLED, true),
    RATE_LIMIT_ENABLED: parseBoolean(process.env.RATE_LIMIT_ENABLED, true),
    TRUST_PROXY_HOPS: Math.max(0, parseIntWithFallback(process.env.TRUST_PROXY_HOPS, 1)),
  };
};

export const config: EnvConfig = getEnv();
