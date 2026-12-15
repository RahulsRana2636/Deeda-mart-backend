import type { UserRepository, UserWithProfileData } from '../ports/UserRepository.js';
import { NotFoundError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetMyProfileDependencies {
  userRepository: UserRepository;
}

export type GetMyProfileUseCase = (userId: string) => Promise<UserWithProfileData>;

export const createGetMyProfile =
  ({ userRepository }: GetMyProfileDependencies): GetMyProfileUseCase =>
  async (userId: string): Promise<UserWithProfileData> => {
    if (!userId) {
      throw new UnauthorizedError('Authentication required.');
    }

    const [user, profile] = await Promise.all([
      userRepository.findById(userId),
      userRepository.findProfileById(userId),
    ]);

    if (!user) {
      throw new NotFoundError('User account not found.');
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status || 'active',
      name: profile?.name ?? 'User',
      phone_number: profile?.phoneNumber ?? null,
      address: profile?.address ?? null,
      avatar_url: profile?.avatarUrl ?? null,
      created_at: user.createdAt ? user.createdAt.toISOString() : undefined,
    };
  };
