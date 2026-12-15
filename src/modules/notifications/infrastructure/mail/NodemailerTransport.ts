import nodemailer, { type Transporter } from 'nodemailer';
import type {
  EmailTransportPort,
  SendMailParams,
  SendMailResult,
} from '../../application/ports/EmailTransportPort.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface NodemailerTransportConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromAddress: string;
}

export const createNodemailerTransport = (
  config: NodemailerTransportConfig,
  customTransporter?: Transporter,
): EmailTransportPort => {
  const isConfigured = Boolean(
    config.enabled && config.host && config.user && config.pass,
  );

  const transporter: Transporter | null = customTransporter
    ? customTransporter
    : isConfigured
      ? nodemailer.createTransport({
          host: config.host,
          port: config.port,
          secure: config.secure,
          pool: true,
          maxConnections: 3,
          maxMessages: 50,
          auth: {
            user: config.user,
            pass: config.pass,
          },
        })
      : null;

  const formattedFrom = config.fromName
    ? `"${config.fromName.replace(/"/g, '')}" <${config.fromAddress}>`
    : config.fromAddress;

  return {
    async sendMail(params: SendMailParams): Promise<SendMailResult> {
      if (!transporter) {
        logger.info('[EMAIL_DRY_RUN] SMTP not configured or EMAIL_ENABLED=false; skipping actual send', {
          to: params.to,
          subject: params.subject,
        });
        return {
          messageId: `dry-run-${Date.now()}`,
          dryRun: true,
        };
      }

      const info = await transporter.sendMail({
        from: formattedFrom,
        to: params.to,
        subject: params.subject,
        html: params.html,
        text: params.text,
        attachments: params.attachments?.map((att) => ({
          filename: att.filename,
          content: att.content,
          contentType: att.contentType,
        })),
      });

      return {
        messageId: info?.messageId || null,
        dryRun: false,
      };
    },

    async verifyConnection(): Promise<boolean> {
      if (!transporter) {
        logger.warn('Email transport running in dry-run mode (configure SMTP_USER and SMTP_PASS in backend/.env to send real emails).');
        return false;
      }

      try {
        await transporter.verify();
        logger.info('Nodemailer SMTP transport verified and ready', {
          host: config.host,
          port: config.port,
          from: config.fromAddress,
        });
        return true;
      } catch (err) {
        logger.warn('Nodemailer SMTP verification failed on startup (emails will queue for retry)', {
          host: config.host,
          port: config.port,
          error: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    },
  };
};
