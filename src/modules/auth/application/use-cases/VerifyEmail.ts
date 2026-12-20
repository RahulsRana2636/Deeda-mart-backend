import type { UserRepository } from '../../../users/application/ports/UserRepository.js';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import type { ITokenService } from '../../../../infrastructure/auth/TokenService.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import { config } from '../../../../config/env.config.js';
import { NotFoundError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface VerifyEmailDependencies {
  userRepository: UserRepository;
  authSecurityRepository: AuthSecurityRepository;
  tokenService: ITokenService;
  eventBus?: IEventBus;
}

export const createVerifyEmailUseCases = ({
  userRepository,
  authSecurityRepository,
  tokenService,
  eventBus,
}: VerifyEmailDependencies) => ({
  async requestVerification(params: {
    userId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ message: string; alreadyVerified?: boolean }> {
    const user = await userRepository.findById(params.userId);
    if (!user) throw new NotFoundError('User not found');

    if (user.emailVerified) {
      return { message: 'Email is already verified.', alreadyVerified: true };
    }

    const latest = await authSecurityRepository.getLatestEmailVerificationToken(user.id);
    if (latest && !latest.usedAt) {
      const elapsedMs = Date.now() - new Date(latest.createdAt).getTime();
      if (elapsedMs < 60_000) {
        throw new ValidationError('Please wait at least 60 seconds before requesting another verification email.');
      }
    }

    const rawToken = tokenService.generateOpaqueToken(32);
    const tokenHash = tokenService.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + config.EMAIL_VERIFICATION_TTL_HOURS * 60 * 60 * 1000);

    await authSecurityRepository.createEmailVerificationToken(user.id, tokenHash, expiresAt);

    const profile = await userRepository.findProfileById(user.id);
    const verificationUrl = `${config.FRONTEND_URL}/verify-email?token=${encodeURIComponent(rawToken)}`;

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.VERIFICATION_REQUESTED, {
        userId: user.id,
        email: user.email,
        name: profile?.name || 'Customer',
        verificationUrl,
        expiresInMinutes: config.EMAIL_VERIFICATION_TTL_HOURS * 60,
      }),
    );

    await authSecurityRepository.recordAuditLog({
      actorId: user.id,
      targetUserId: user.id,
      eventType: 'EMAIL_VERIFICATION_REQUESTED',
      severity: 'info',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return { message: 'Verification email sent. Please check your inbox.' };
  },

  async confirmVerification(params: {
    token: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ message: string }> {
    const cleanToken = params.token?.trim();
    if (!cleanToken) {
      throw new ValidationError('Verification token is required');
    }

    const tokenHash = tokenService.hashToken(cleanToken);
    const record = await authSecurityRepository.findValidEmailVerificationToken(tokenHash);
    if (!record) {
      throw new ValidationError('Verification link is invalid or has expired.');
    }

    await userRepository.markEmailVerified?.(record.userId);
    await authSecurityRepository.markEmailVerificationTokenUsed(record.id);

    await authSecurityRepository.recordAuditLog({
      actorId: record.userId,
      targetUserId: record.userId,
      eventType: 'EMAIL_VERIFIED',
      severity: 'info',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return { message: 'Your email has been verified successfully.' };
  },
});
