import { UserRepository } from '../../../users/application/ports/UserRepository.js';
import { IPasswordHashPort } from '../ports/AuthPorts.js';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import type { ITokenService } from '../../../../infrastructure/auth/TokenService.js';
import { RegisterInputDTO, RegisterResultDTO } from '../dto/AuthDTO.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { resolveEntityImageUrl } from '../../../../infrastructure/media/resolveMediaUrl.js';
import { ConflictError, ValidationError } from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import { config } from '../../../../config/env.config.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface RegisterReferralPort {
  ensureAccount(userId: string): Promise<unknown>;
  applyReferralCode(params: { userId: string; referralCode: string }): Promise<unknown>;
  validateReferralCode(code: string): Promise<unknown>;
}

export interface RegisterUserDependencies {
  userRepository: UserRepository;
  passwordHasher: IPasswordHashPort;
  mediaStorage?: MediaStoragePort;
  eventBus?: IEventBus;
  referralPort?: RegisterReferralPort;
  authSecurityRepository?: AuthSecurityRepository;
  tokenService?: ITokenService;
}

export const createRegisterUser =
  ({
    userRepository,
    passwordHasher,
    mediaStorage,
    eventBus,
    referralPort,
    authSecurityRepository,
    tokenService,
  }: RegisterUserDependencies) =>
  async (dto: RegisterInputDTO): Promise<RegisterResultDTO> => {
    const { email, password, role = 'user', name, phone_number, address, avatar_url, referralCode } = dto;

    if (!email || !password || !name) {
      throw new ValidationError('All fields required');
    }

    const cleanedReferralCode = referralCode?.trim().toUpperCase() || '';
    if (cleanedReferralCode && referralPort) {
      await referralPort.validateReferralCode(cleanedReferralCode);
    }

    const existingUser = await userRepository.findByEmail(email);
    if (existingUser) {
      throw new ConflictError('User already exists');
    }

    const resolvedAvatarUrl =
      avatar_url !== undefined && avatar_url !== null && String(avatar_url).trim() !== ''
        ? await resolveEntityImageUrl({
            value: avatar_url,
            folder: 'avatars',
            publicIdPrefix: 'avatar',
            mediaStorage,
          })
        : undefined;

    const hashedPassword = await passwordHasher.hash(password, 10);

    const newUser = await userRepository.createUser({
      email,
      password: hashedPassword,
      role,
    });

    await userRepository.createProfile({
      id: newUser.id,
      name,
      phone_number,
      address,
      avatar_url: resolvedAvatarUrl || undefined,
    });

    if (referralPort) {
      await referralPort.ensureAccount(newUser.id);
      if (cleanedReferralCode) {
        await referralPort.applyReferralCode({
          userId: newUser.id,
          referralCode: cleanedReferralCode,
        });
      }
    }

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.USER_REGISTERED, {
        userId: newUser.id,
        email: newUser.email,
        name,
        role: newUser.role,
      }),
    );

    if (authSecurityRepository && tokenService) {
      const rawToken = tokenService.generateOpaqueToken(32);
      const tokenHash = tokenService.hashToken(rawToken);
      const expiresAt = new Date(
        Date.now() + config.EMAIL_VERIFICATION_TTL_HOURS * 60 * 60 * 1000,
      );
      await authSecurityRepository.createEmailVerificationToken(newUser.id, tokenHash, expiresAt);
      const verificationUrl = `${config.FRONTEND_URL}/verify-email?token=${encodeURIComponent(rawToken)}`;

      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.VERIFICATION_REQUESTED, {
          userId: newUser.id,
          email: newUser.email,
          name,
          verificationUrl,
          expiresInMinutes: config.EMAIL_VERIFICATION_TTL_HOURS * 60,
        }),
      );
    }

    return {
      user: {
        id: newUser.id,
        email: newUser.email,
        role: newUser.role,
        email_verified: Boolean(newUser.emailVerified),
        name,
        phone_number: phone_number ?? null,
        address: address ?? null,
        avatar_url: resolvedAvatarUrl ?? null,
      },
    };
  };
