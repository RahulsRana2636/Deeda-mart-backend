import crypto from 'node:crypto';
import { logger } from '../../../../shared/logger/Logger.js';
import type {
  SmsChannelPort,
  SmsSendRequest,
  SmsSendResult,
  WhatsAppChannelPort,
  WhatsAppSendRequest,
  WhatsAppSendResult,
} from '../../application/ports/CommunicationChannelPorts.js';
import type { SupportTicketRepository } from '../../application/ports/SupportTicketRepository.js';

export const createMockSmsTransport = (enabled: boolean): SmsChannelPort => ({
  isEnabled: () => enabled,
  async sendSms(request: SmsSendRequest): Promise<SmsSendResult> {
    if (!enabled) {
      return { delivered: false, skipped: true };
    }
    const id = `mock-sms-${crypto.randomBytes(6).toString('hex')}`;
    logger.info('[SMS:Mock] Dispatched SMS', { to: request.to, messageId: id });
    return { delivered: true, providerMessageId: id };
  },
});

export interface TwilioSmsConfig {
  enabled: boolean;
  accountSid: string;
  authToken: string;
  fromNumber: string;
}

export const createTwilioSmsTransport = (config: TwilioSmsConfig): SmsChannelPort => ({
  isEnabled: () =>
    Boolean(config.enabled && config.accountSid && config.authToken && config.fromNumber),

  async sendSms(request: SmsSendRequest): Promise<SmsSendResult> {
    if (!this.isEnabled()) {
      return { delivered: false, skipped: true };
    }

    try {
      const url = `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`;
      const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64');
      const body = new URLSearchParams({
        To: request.to,
        From: config.fromNumber,
        Body: request.body,
      });

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });

      const json = (await res.json()) as { sid?: string; message?: string };
      if (!res.ok) {
        return {
          delivered: false,
          error: json?.message || `Twilio HTTP ${res.status}`,
        };
      }

      return { delivered: true, providerMessageId: json.sid ?? null };
    } catch (err) {
      return {
        delivered: false,
        error: err instanceof Error ? err.message : 'SMS send failed',
      };
    }
  },
});

export const createNoopWhatsAppTransport = (enabled = false): WhatsAppChannelPort => ({
  isEnabled: () => enabled,
  async sendMessage(_request: WhatsAppSendRequest): Promise<WhatsAppSendResult> {
    return {
      delivered: false,
      skipped: true,
    };
  },
});

export interface SupportCommunicationDispatcherDeps {
  repository: SupportTicketRepository;
  smsTransport: SmsChannelPort;
  whatsAppTransport: WhatsAppChannelPort;
}

export const createSupportCommunicationDispatcher = (
  deps: SupportCommunicationDispatcherDeps,
) => ({
  async dispatchOptionalChannels(params: {
    ticketId: string;
    userId: string | null;
    phone: string | null;
    templateKey: string;
    smsBody: string;
  }): Promise<void> {
    if (!params.phone) return;

    if (deps.smsTransport.isEnabled()) {
      const smsRes = await deps.smsTransport.sendSms({
        to: params.phone,
        body: params.smsBody,
        metadata: { ticketId: params.ticketId },
      });

      await deps.repository
        .logCommunicationDelivery({
          ticketId: params.ticketId,
          userId: params.userId,
          channel: 'sms',
          recipient: params.phone,
          templateKey: params.templateKey,
          status: smsRes.delivered ? 'sent' : smsRes.skipped ? 'skipped_disabled' : 'failed',
          providerMessageId: smsRes.providerMessageId ?? null,
          errorMessage: smsRes.error ?? null,
        })
        .catch(() => undefined);
    }

    if (deps.whatsAppTransport.isEnabled()) {
      const waRes = await deps.whatsAppTransport.sendMessage({
        to: params.phone,
        body: params.smsBody,
        templateName: params.templateKey,
      });

      await deps.repository
        .logCommunicationDelivery({
          ticketId: params.ticketId,
          userId: params.userId,
          channel: 'whatsapp',
          recipient: params.phone,
          templateKey: params.templateKey,
          status: waRes.delivered ? 'sent' : waRes.skipped ? 'skipped_disabled' : 'failed',
          providerMessageId: waRes.providerMessageId ?? null,
          errorMessage: waRes.error ?? null,
        })
        .catch(() => undefined);
    }
  },
});
