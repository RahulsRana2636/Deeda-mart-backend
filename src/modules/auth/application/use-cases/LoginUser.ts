import { UserRepository } from '../../../users/application/ports/UserRepository.js';
import { IPasswordHashPort, IAuthTokenPort } from '../ports/AuthPorts.js';
import { LoginInputDTO, LoginResultDTO } from '../dto/AuthDTO.js';
import { ForbiddenError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface LoginUserDependencies {
  userRepository: UserRepository;
  passwordHasher: IPasswordHashPort;
  tokenService: IAuthTokenPort;
}

export const createLoginUser =
  ({ userRepository, passwordHasher, tokenService }: LoginUserDependencies) =>
  async (dto: LoginInputDTO): Promise<LoginResultDTO> => {
    const { email, password } = dto;

    if (!email || !password) {
      throw new ValidationError('Email and password are required');
    }

    const user = await userRepository.findByEmail(email);
    if (!user || !user.password) {
      throw new ValidationError('Invalid email');
    }

    if (user.status && user.status !== 'active') {
      const reasonSuffix = user.suspendedReason ? ` Reason: ${user.suspendedReason}` : '';
      throw new ForbiddenError(`Your account has been ${user.status}.${reasonSuffix}`);
    }

    const isMatch = await passwordHasher.compare(password, user.password);
    if (!isMatch) {
      throw new ValidationError('Invalid password');
    }

    const token = tokenService.generateToken({
      id: user.id,
      role: user.role,
    });

    await userRepository.updateLastLogin?.(user.id).catch(() => {});

    const profile = await userRepository.findProfileById(user.id);

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status || 'active',
        name: profile?.name || 'User',
        phone_number: profile?.phoneNumber ?? null,
        address: profile?.address ?? null,
        avatar_url: profile?.avatarUrl ?? null,
      },
    };
  };
