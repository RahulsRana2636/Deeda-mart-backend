import { UserRepository } from '../ports/UserRepository.js';

export interface UserStatsResult {
  totalUsers: number;
  activeUsers: number;
}

export interface CountUsersDependencies {
  userRepository: UserRepository;
}

export const createCountUsers =
  ({ userRepository }: CountUsersDependencies) =>
  async (): Promise<UserStatsResult> => {
    const [totalUsers, activeUsers] = await Promise.all([
      userRepository.countUsers(),
      userRepository.countActiveUsers(),
    ]);

    return { totalUsers, activeUsers };
  };
