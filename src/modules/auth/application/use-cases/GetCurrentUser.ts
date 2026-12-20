import { UserRepository } from '../../../users/application/ports/UserRepository.js';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import { AuthUserResponseDTO } from '../dto/AuthDTO.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetCurrentUserDependencies {
  userRepository: UserRepository;
  authSecurityRepository?: AuthSecurityRepository;
}

export const createGetCurrentUser =
  ({ userRepository, authSecurityRepository }: GetCurrentUserDependencies) =>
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

    const [profile, oauthAccounts] = await Promise.all([
      userRepository.findProfileById(userId),
      authSecurityRepository ? authSecurityRepository.listOAuthAccountsByUser(userId) : Promise.resolve([]),
    ]);

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status || 'active',
      email_verified: Boolean(user.emailVerified),
      has_password: Boolean(user.password),
      linked_providers: oauthAccounts.map((acc) => acc.provider),
      name: profile?.name || 'User',
      phone_number: profile?.phoneNumber ?? null,
      address: profile?.address ?? null,
      avatar_url: profile?.avatarUrl ?? null,
    };
  };
