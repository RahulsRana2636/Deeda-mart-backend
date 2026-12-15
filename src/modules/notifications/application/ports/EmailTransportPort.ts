export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface SendMailParams {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: EmailAttachment[];
}

export interface SendMailResult {
  messageId: string | null;
  dryRun?: boolean;
}

export interface EmailTransportPort {
  sendMail(params: SendMailParams): Promise<SendMailResult>;
  verifyConnection(): Promise<boolean>;
}
