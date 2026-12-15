import { UserRepository } from '../../../users/application/ports/UserRepository.js';
import { AuthUserResponseDTO } from '../dto/AuthDTO.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetCurrentUserDependencies {
  userRepository: UserRepository;
}

export const createGetCurrentUser =
  ({ userRepository }: GetCurrentUserDependencies) =>
  async (userId: string): Promise<AuthUserResponseDTO> => {
    if (!userId) {
      throw new UnauthorizedError('Not authenticated');
    }

    const user = await userRepository.findById(userId);
    if (!user) {
      throw new NotFoundError('User not found');
    }

    if (user.status && user.status !== 'active') {
      const reasonSuffix = user.suspendedReason ? ` Reason: ${user.suspendedReason}` : '';
      throw new ForbiddenError(`Your account has been ${user.status}.${reasonSuffix}`);
    }

    const profile = await userRepository.findProfileById(userId);

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status || 'active',
      name: profile?.name || 'User',
      phone_number: profile?.phoneNumber ?? null,
      address: profile?.address ?? null,
      avatar_url: profile?.avatarUrl ?? null,
    };
  };
