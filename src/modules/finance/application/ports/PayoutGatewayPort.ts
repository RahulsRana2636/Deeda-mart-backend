import type { PayoutMethod } from '../../domain/entities/FinanceEntities.js';

export interface PayoutExecutionRequest {
  settlementId: string;
  settlementNumber: string;
  amount: number;
  currency: string;
  payoutMethod: PayoutMethod;
  payoutReference?: string;
  destination: Record<string, unknown>;
}

export interface PayoutExecutionResult {
  gateway: string;
  payoutReference: string;
  status: 'completed' | 'processing';
  gatewayPayload?: Record<string, unknown>;
}

export interface PayoutGatewayPort {
  readonly gatewayName: string;
  executePayout(req: PayoutExecutionRequest): Promise<PayoutExecutionResult>;
}
