import type {
  EmailTransportPort,
  SendMailParams,
  SendMailResult,
} from '../../application/ports/EmailTransportPort.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface ResendHttpTransportConfig {
  enabled: boolean;
  apiKey: string;
  fromName: string;
  fromAddress: string;
  endpoint?: string;
  timeoutMs?: number;
}

const DEFAULT_RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_TIMEOUT_MS = 15_000;

const parseRecipients = (to: string): string[] => {
  return to
    .split(',')
    .map((addr) => addr.trim())
    .filter(Boolean);
};

export const createResendHttpTransport = (
  config: ResendHttpTransportConfig,
  customFetch: typeof fetch = globalThis.fetch,
): EmailTransportPort => {
  const apiKey = (config.apiKey || '').trim();
  const fromAddress = (config.fromAddress || '').trim();
  const fromName = (config.fromName || '').trim();
  const endpoint = (config.endpoint || DEFAULT_RESEND_ENDPOINT).trim();
  const timeoutMs = Math.max(1000, config.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const isConfigured = Boolean(config.enabled && apiKey && fromAddress);
  const formattedFrom = fromName
    ? `"${fromName.replace(/"/g, '')}" <${fromAddress}>`
    : fromAddress;

  return {
    async sendMail(params: SendMailParams): Promise<SendMailResult> {
      if (!isConfigured) {
        logger.info('[EMAIL_DRY_RUN] Resend API key not configured or EMAIL_ENABLED=false; skipping actual send', {
          to: params.to,
          subject: params.subject,
        });
        return {
          messageId: `dry-run-${Date.now()}`,
          dryRun: true,
        };
      }

      const recipients = parseRecipients(params.to);
      if (recipients.length === 0) {
        throw new Error('Resend email send failed: recipient email address is empty');
      }

      const body: Record<string, unknown> = {
        from: formattedFrom,
        to: recipients.length === 1 ? recipients[0] : recipients,
        subject: params.subject,
        html: params.html,
        text: params.text,
      };

      if (params.attachments && params.attachments.length > 0) {
        body.attachments = params.attachments.map((att) => ({
          filename: att.filename,
          content: att.content.toString('base64'),
          content_type: att.contentType,
        }));
      }

      const response = await customFetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawText = await response.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!response.ok) {
        const apiMessage =
          typeof parsed?.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : rawText || response.statusText || 'Unknown error';
        throw new Error(`Resend API error (${response.status}): ${apiMessage}`);
      }

      const messageId = typeof parsed?.id === 'string' ? parsed.id : null;
      return {
        messageId,
        dryRun: false,
      };
    },

    async verifyConnection(): Promise<boolean> {
      if (!isConfigured) {
        logger.warn(
          'Email transport running in dry-run mode (configure RESEND_API_KEY and EMAIL_FROM_ADDRESS to send real emails).',
        );
        return false;
      }

      logger.info('Resend HTTPS transport configured and ready', {
        endpoint,
        from: fromAddress,
      });
      return true;
    },
  };
};
