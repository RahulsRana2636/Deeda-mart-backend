import { UserRepository } from '../../../users/application/ports/UserRepository.js';
import { IPasswordHashPort, IAuthTokenPort } from '../ports/AuthPorts.js';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import type { ITokenService } from '../../../../infrastructure/auth/TokenService.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import { LoginInputDTO, LoginResultDTO } from '../dto/AuthDTO.js';
import { ForbiddenError, ValidationError } from '../../../../shared/errors/DomainErrors.js';
import { createSessionAndTokens, parseDeviceLabel } from './AuthSecurityService.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface LoginUserDependencies {
  userRepository: UserRepository;
  passwordHasher: IPasswordHashPort;
  tokenService: IAuthTokenPort | ITokenService;
  authSecurityRepository?: AuthSecurityRepository;
  eventBus?: IEventBus;
}

export const createLoginUser =
  ({
    userRepository,
    passwordHasher,
    tokenService,
    authSecurityRepository,
    eventBus,
  }: LoginUserDependencies) =>
  async (dto: LoginInputDTO): Promise<LoginResultDTO> => {
    const { email, password, ipAddress, userAgent } = dto;

    if (!email || !password) {
      throw new ValidationError('Email and password are required');
    }

    const cleanEmail = email.trim().toLowerCase();
    const deviceLabel = parseDeviceLabel(userAgent);
    const user = await userRepository.findByEmail(cleanEmail);

    if (!user || !user.password) {
      await authSecurityRepository?.recordLoginHistory({
        userId: user?.id ?? null,
        emailAttempted: cleanEmail,
        provider: 'password',
        status: 'failed',
        failureReason: user ? 'oauth_only_account' : 'invalid_email',
        ipAddress,
        userAgent,
        deviceLabel,
      });
      throw new ValidationError(
        user && !user.password
          ? 'This account uses Google Sign-In. Please continue with Google.'
          : 'Invalid email',
      );
    }

    if (user.status && user.status !== 'active') {
      await authSecurityRepository?.recordLoginHistory({
        userId: user.id,
        emailAttempted: cleanEmail,
        provider: 'password',
        status: 'blocked',
        failureReason: `account_${user.status}`,
        ipAddress,
        userAgent,
        deviceLabel,
      });
      const reasonSuffix = user.suspendedReason ? ` Reason: ${user.suspendedReason}` : '';
      throw new ForbiddenError(`Your account has been ${user.status}.${reasonSuffix}`);
    }

    const isMatch = await passwordHasher.compare(password, user.password);
    if (!isMatch) {
      await authSecurityRepository?.recordLoginHistory({
        userId: user.id,
        emailAttempted: cleanEmail,
        provider: 'password',
        status: 'failed',
        failureReason: 'invalid_password',
        ipAddress,
        userAgent,
        deviceLabel,
      });
      throw new ValidationError('Invalid password');
    }

    let token: string;
    let refreshToken: string | undefined;
    let sessionId: string | undefined;

    if (
      authSecurityRepository &&
      'generateOpaqueToken' in tokenService &&
      'hashToken' in tokenService
    ) {
      const seenBefore = await authSecurityRepository.hasSeenDeviceBefore(user.id, deviceLabel);
      const isNewDevice = !seenBefore;

      await authSecurityRepository.recordLoginHistory({
        userId: user.id,
        emailAttempted: cleanEmail,
        provider: 'password',
        status: 'success',
        ipAddress,
        userAgent,
        deviceLabel,
        isNewDevice,
      });

      const sessionTokens = await createSessionAndTokens({
        userId: user.id,
        role: user.role,
        emailVerified: Boolean(user.emailVerified),
        ipAddress,
        userAgent,
        tokenService,
        authSecurityRepository,
      });

      token = sessionTokens.accessToken;
      refreshToken = sessionTokens.refreshToken;
      sessionId = sessionTokens.sessionId;

      if (isNewDevice) {
        const profile = await userRepository.findProfileById(user.id);
        eventBus?.publishAsync(
          createDomainEvent(NOTIFICATION_EVENTS.SECURITY_ALERT, {
            title: 'New sign-in to your Deeda-Mart account',
            message: `A new sign-in was detected from ${deviceLabel}${ipAddress ? ` (IP: ${ipAddress})` : ''}. If this wasn't you, change your password immediately.`,
            severity: 'info',
            email: user.email,
            userId: user.id,
            name: profile?.name || 'Customer',
          }),
        );
      }
    } else {
      token = tokenService.generateToken({
        id: user.id,
        role: user.role,
      });
    }

    await userRepository.updateLastLogin?.(user.id).catch(() => {});

    const profile = await userRepository.findProfileById(user.id);

    return {
      token,
      refreshToken,
      sessionId,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status || 'active',
        email_verified: Boolean(user.emailVerified),
        has_password: true,
        name: profile?.name || 'User',
        phone_number: profile?.phoneNumber ?? null,
        address: profile?.address ?? null,
        avatar_url: profile?.avatarUrl ?? null,
      },
    };
  };
