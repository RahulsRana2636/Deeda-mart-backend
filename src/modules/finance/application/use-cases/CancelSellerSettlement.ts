import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';
import type { FinanceRepository } from '../ports/FinanceRepository.js';

export const createCancelSellerSettlement =
  ({ financeRepository }: { financeRepository: FinanceRepository }) =>
  async (input: {
    actorId: string;
    actorRole: string;
    settlementId: string;
    reason?: string;
  }) => {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can cancel settlements.');
    }
    if (!input.settlementId?.trim()) {
      throw new ValidationError('settlementId is required.');
    }

    const res = await financeRepository.reviewSettlementAtomically({
      settlementId: input.settlementId.trim(),
      actorId: input.actorId,
      actorRole: input.actorRole,
      decision: 'cancelled',
      reason: input.reason?.trim() || 'Cancelled by seller',
    });

    return financeRepository.findSettlementById(res.settlementId);
  };

export type CancelSellerSettlementUseCase = ReturnType<typeof createCancelSellerSettlement>;
