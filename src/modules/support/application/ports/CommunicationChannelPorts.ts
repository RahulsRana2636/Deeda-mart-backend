export interface SmsSendRequest {
  to: string;
  body: string;
  metadata?: Record<string, unknown>;
}

export interface SmsSendResult {
  delivered: boolean;
  skipped?: boolean;
  providerMessageId?: string | null;
  error?: string | null;
}

export interface SmsChannelPort {
  isEnabled(): boolean;
  sendSms(request: SmsSendRequest): Promise<SmsSendResult>;
}

export interface WhatsAppSendRequest {
  to: string;
  templateName?: string;
  body: string;
  metadata?: Record<string, unknown>;
}

export interface WhatsAppSendResult {
  delivered: boolean;
  skipped?: boolean;
  providerMessageId?: string | null;
  error?: string | null;
}

export interface WhatsAppChannelPort {
  isEnabled(): boolean;
  sendMessage(request: WhatsAppSendRequest): Promise<WhatsAppSendResult>;
}
