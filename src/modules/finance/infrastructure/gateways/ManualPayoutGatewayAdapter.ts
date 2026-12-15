import { ValidationError } from '../../../../shared/errors/DomainErrors.js';
import type {
  PayoutExecutionRequest,
  PayoutExecutionResult,
  PayoutGatewayPort,
} from '../../application/ports/PayoutGatewayPort.js';

export const createManualPayoutGatewayAdapter = (): PayoutGatewayPort => ({
  gatewayName: 'manual',
  async executePayout(req: PayoutExecutionRequest): Promise<PayoutExecutionResult> {
    const reference = req.payoutReference?.trim();
    if (!reference) {
      throw new ValidationError('Payout UTR / bank reference number is required for manual payout settlement.');
    }
    return {
      gateway: 'manual',
      payoutReference: reference,
      status: 'completed',
      gatewayPayload: {
        method: req.payoutMethod,
        recordedAt: new Date().toISOString(),
      },
    };
  },
});
