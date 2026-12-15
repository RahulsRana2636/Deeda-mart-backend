import { AdminDashboardStatsDTO } from '../dto/AdminDashboardDTO.js';

export interface GetDashboardStatsDependencies {
  countUsers: () => Promise<{ totalUsers: number; activeUsers: number }>;
  countProducts: () => Promise<number>;
  countShops: () => Promise<number>;
  countWholesalers: () => Promise<number>;
}

export const createGetDashboardStats =
  ({ countUsers, countProducts, countShops, countWholesalers }: GetDashboardStatsDependencies) =>
  async (): Promise<AdminDashboardStatsDTO> => {
    const [userStats, totalProducts, totalShops, totalWholesalers] = await Promise.all([
      countUsers(),
      countProducts().catch(() => 0),
      countShops().catch(() => 0),
      countWholesalers().catch(() => 0),
    ]);

    return {
      totalUsers: userStats.totalUsers,
      activeUsers: userStats.activeUsers,
      totalProducts,
      totalShops,
      totalWholesalers,
    };
  };
