import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import {
  validatePayoutAccountInput,
  type PayoutAccountType,
  type PayoutAccountVerificationStatus,
} from '../../domain/entities/FinanceEntities.js';
import type { FinanceRepository } from '../ports/FinanceRepository.js';

export const createManageSellerPayoutAccounts = ({
  financeRepository,
}: {
  financeRepository: FinanceRepository;
}) => ({
  async listAccounts(input: { actorId: string; actorRole: string; shopId?: string }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can manage payout accounts.');
    }
    return financeRepository.listPayoutAccounts({
      sellerId: input.actorRole === 'admin' ? undefined : input.actorId,
      shopId: input.shopId,
    });
  },

  async addAccount(input: {
    actorId: string;
    actorRole: string;
    shopId: string;
    accountType: PayoutAccountType;
    accountHolderName: string;
    bankName?: string;
    accountNumber?: string;
    ifscCode?: string;
    upiId?: string;
    isPrimary?: boolean;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can add payout accounts.');
    }

    const validated = validatePayoutAccountInput(input);
    const shop = await financeRepository.findShopById(validated.shopId);
    if (!shop) {
      throw new NotFoundError(`Shop ${validated.shopId} not found.`);
    }
    if (input.actorRole !== 'admin' && shop.ownerId !== input.actorId) {
      throw new ForbiddenError('You do not own this shop.');
    }

    const existing = await financeRepository.listPayoutAccounts({ shopId: validated.shopId });
    const isPrimary = input.isPrimary !== undefined ? Boolean(input.isPrimary) : existing.length === 0;

    return financeRepository.createPayoutAccount({
      ...validated,
      sellerId: shop.ownerId,
      isPrimary,
    });
  },

  async setPrimary(input: { actorId: string; actorRole: string; accountId: string }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can manage payout accounts.');
    }

    const account = await financeRepository.findPayoutAccountById(input.accountId);
    if (!account) throw new NotFoundError(`Payout account ${input.accountId} not found.`);
    if (input.actorRole !== 'admin' && account.sellerId !== input.actorId) {
      throw new ForbiddenError('You do not own this payout account.');
    }
    return financeRepository.setPrimaryPayoutAccount(account.id, account.shopId);
  },

  async removeAccount(input: { actorId: string; actorRole: string; accountId: string }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can delete payout accounts.');
    }

    const account = await financeRepository.findPayoutAccountById(input.accountId);
    if (!account) throw new NotFoundError(`Payout account ${input.accountId} not found.`);
    if (input.actorRole !== 'admin' && account.sellerId !== input.actorId) {
      throw new ForbiddenError('You do not own this payout account.');
    }
    await financeRepository.deletePayoutAccount(account.id);
    return { deleted: true, accountId: account.id };
  },

  async verifyAccount(input: {
    actorId: string;
    actorRole: string;
    accountId: string;
    status: PayoutAccountVerificationStatus;
    rejectionReason?: string;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'admin') {
      throw new ForbiddenError('Only administrators can verify payout accounts.');
    }
    if (!['verified', 'rejected', 'pending'].includes(input.status)) {
      throw new ValidationError('Verification status must be verified, rejected, or pending.');
    }
    if (input.status === 'rejected' && !input.rejectionReason?.trim()) {
      throw new ValidationError('Rejection reason is required when rejecting a payout account.');
    }
    return financeRepository.verifyPayoutAccount({
      accountId: input.accountId,
      adminId: input.actorId,
      status: input.status,
      rejectionReason: input.rejectionReason?.trim() || null,
    });
  },
});

export type ManageSellerPayoutAccountsUseCases = ReturnType<typeof createManageSellerPayoutAccounts>;
