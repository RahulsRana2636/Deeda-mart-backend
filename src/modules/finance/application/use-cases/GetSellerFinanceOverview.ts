import { ForbiddenError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';
import type { FinanceRepository } from '../ports/FinanceRepository.js';

export const createGetSellerFinanceOverview = ({
  financeRepository,
}: {
  financeRepository: FinanceRepository;
}) => ({
  async getOverview(input: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    page?: number;
    limit?: number;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can access seller finances.');
    }

    const sellerFilter = input.actorRole === 'admin' ? undefined : input.actorId;
    if (input.shopId && input.actorRole !== 'admin') {
      const shop = await financeRepository.findShopById(input.shopId);
      if (!shop || shop.ownerId !== input.actorId) {
        throw new ForbiddenError('You do not have access to this shop.');
      }
    }

    const [balancesRes, ledgerRes, payoutAccounts, settlementsRes, settings] = await Promise.all([
      financeRepository.getSellerBalances({ sellerId: sellerFilter, shopId: input.shopId, limit: 50 }),
      financeRepository.getSellerLedgerEntries({
        sellerId: sellerFilter,
        shopId: input.shopId,
        page: input.page,
        limit: input.limit || 20,
      }),
      financeRepository.listPayoutAccounts({ sellerId: sellerFilter, shopId: input.shopId }),
      financeRepository.listSettlements({ sellerId: sellerFilter, shopId: input.shopId, limit: 20 }),
      financeRepository.getPlatformFinanceSettings(),
    ]);

    return {
      balances: balancesRes.items,
      ledger: ledgerRes.items,
      ledgerPagination: {
        total: ledgerRes.total,
        page: ledgerRes.page,
        limit: ledgerRes.limit,
        totalPages: ledgerRes.totalPages,
      },
      payoutAccounts,
      recentSettlements: settlementsRes.items,
      settings: {
        minSettlementAmount: settings.minSettlementAmount,
        maxSettlementAmount: settings.maxSettlementAmount,
        defaultCommissionRateBps: settings.defaultCommissionRateBps,
        payoutModesEnabled: settings.payoutModesEnabled,
        currency: settings.currency,
      },
    };
  },

  async getSellerLedger(input: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    entryType?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can view seller ledgers.');
    }
    if (input.shopId && input.actorRole !== 'admin') {
      const shop = await financeRepository.findShopById(input.shopId);
      if (!shop || shop.ownerId !== input.actorId) {
        throw new ForbiddenError('You do not have access to this shop.');
      }
    }
    return financeRepository.getSellerLedgerEntries({
      sellerId: input.actorRole === 'admin' ? undefined : input.actorId,
      shopId: input.shopId,
      entryType: input.entryType,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      search: input.search,
      page: input.page,
      limit: input.limit,
    });
  },

  async getSellerCommissionReport(input: {
    actorId: string;
    actorRole: string;
    shopId?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    if (!input.actorId) throw new UnauthorizedError('Authentication required.');
    if (input.actorRole !== 'shopkeeper' && input.actorRole !== 'admin') {
      throw new ForbiddenError('Only shopkeepers and admins can view seller commission reports.');
    }
    if (input.shopId && input.actorRole !== 'admin') {
      const shop = await financeRepository.findShopById(input.shopId);
      if (!shop || shop.ownerId !== input.actorId) {
        throw new ForbiddenError('You do not have access to this shop.');
      }
    }
    return financeRepository.getCommissionReport({
      sellerId: input.actorRole === 'admin' ? undefined : input.actorId,
      shopId: input.shopId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
    });
  },
});

export type GetSellerFinanceOverviewUseCases = ReturnType<typeof createGetSellerFinanceOverview>;
