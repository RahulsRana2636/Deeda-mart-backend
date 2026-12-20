const SENSITIVE_KEY_PATTERN =
  /^(password|currentPassword|newPassword|confirmPassword|token|accessToken|refreshToken|idToken|secret|authorization|cookie|set-cookie|apiKey|signature|codeVerifier|code_verifier)$/i;

export const redactSensitiveData = (value: unknown, depth = 0): unknown => {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitiveData(val, depth + 1);
      }
    }
    return out;
  }
  return value;
};

export interface ILogger {
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, error?: unknown, context?: Record<string, unknown>): void;
  debug(message: string, context?: Record<string, unknown>): void;
}

export const createLogger = (): ILogger => ({
  info(message: string, context?: Record<string, unknown>): void {
    const safeContext = context ? redactSensitiveData(context) : undefined;
    console.log(`[INFO] ${new Date().toISOString()} - ${message}`, safeContext ? JSON.stringify(safeContext) : '');
  },

  warn(message: string, context?: Record<string, unknown>): void {
    const safeContext = context ? redactSensitiveData(context) : undefined;
    console.warn(`[WARN] ${new Date().toISOString()} - ${message}`, safeContext ? JSON.stringify(safeContext) : '');
  },

  error(message: string, error?: unknown, context?: Record<string, unknown>): void {
    const safeContext = context ? redactSensitiveData(context) : undefined;
    const safeError =
      process.env.NODE_ENV === 'production' && error instanceof Error
        ? { name: error.name, message: error.message }
        : error;
    console.error(`[ERROR] ${new Date().toISOString()} - ${message}`, safeError, safeContext ? JSON.stringify(safeContext) : '');
  },

  debug(message: string, context?: Record<string, unknown>): void {
    if (process.env.NODE_ENV !== 'production') {
      const safeContext = context ? redactSensitiveData(context) : undefined;
      console.debug(`[DEBUG] ${new Date().toISOString()} - ${message}`, safeContext ? JSON.stringify(safeContext) : '');
    }
  },
});

export const logger = createLogger();
