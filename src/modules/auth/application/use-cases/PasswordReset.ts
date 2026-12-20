import type { UserRepository } from '../../../users/application/ports/UserRepository.js';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import type { IPasswordHashPort } from '../ports/AuthPorts.js';
import type { ITokenService } from '../../../../infrastructure/auth/TokenService.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import { config } from '../../../../config/env.config.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface PasswordResetDependencies {
  userRepository: UserRepository;
  authSecurityRepository: AuthSecurityRepository;
  passwordHasher: IPasswordHashPort;
  tokenService: ITokenService;
  eventBus?: IEventBus;
}

export const createPasswordResetUseCases = ({
  userRepository,
  authSecurityRepository,
  passwordHasher,
  tokenService,
  eventBus,
}: PasswordResetDependencies) => ({
  async requestPasswordReset(params: {
    email: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ message: string }> {
    const cleanEmail = params.email.trim().toLowerCase();
    const user = await userRepository.findByEmail(cleanEmail);

    // Always return generic response to prevent email enumeration
    const genericMessage =
      'If an account with that email exists, a password reset link has been sent.';

    if (!user || (user.status && user.status !== 'active')) {
      return { message: genericMessage };
    }

    const rawToken = tokenService.generateOpaqueToken(32);
    const tokenHash = tokenService.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + config.PASSWORD_RESET_TTL_MINUTES * 60 * 1000);

    await authSecurityRepository.createPasswordResetToken(
      user.id,
      tokenHash,
      expiresAt,
      params.ipAddress,
    );

    const profile = await userRepository.findProfileById(user.id);
    const resetUrl = `${config.FRONTEND_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.PASSWORD_RESET_REQUESTED, {
        userId: user.id,
        email: user.email,
        name: profile?.name || 'Customer',
        resetUrl,
        expiresInMinutes: config.PASSWORD_RESET_TTL_MINUTES,
      }),
    );

    await authSecurityRepository.recordAuditLog({
      actorId: user.id,
      targetUserId: user.id,
      eventType: 'PASSWORD_RESET_REQUESTED',
      severity: 'info',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return { message: genericMessage };
  },

  async confirmPasswordReset(params: {
    token: string;
    newPassword: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ message: string }> {
    const cleanToken = params.token?.trim();
    if (!cleanToken || !params.newPassword) {
      throw new ValidationError('Reset token and new password are required');
    }

    const tokenHash = tokenService.hashToken(cleanToken);
    const record = await authSecurityRepository.findValidPasswordResetToken(tokenHash);
    if (!record) {
      throw new ValidationError('Password reset link is invalid or has expired.');
    }

    const hashedPassword = await passwordHasher.hash(params.newPassword, 10);
    await userRepository.updatePassword?.(record.userId, hashedPassword);
    await authSecurityRepository.markPasswordResetTokenUsed(record.id);
    await authSecurityRepository.revokeAllUserSessions(record.userId, 'password_reset');

    await authSecurityRepository.recordAuditLog({
      actorId: record.userId,
      targetUserId: record.userId,
      eventType: 'PASSWORD_RESET_COMPLETED',
      severity: 'warning',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    const user = await userRepository.findById(record.userId);
    const profile = await userRepository.findProfileById(record.userId);
    if (user) {
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SECURITY_ALERT, {
          title: 'Your Deeda-Mart password was reset',
          message:
            'Your account password was recently reset and all active sessions were signed out. If this was not you, contact support immediately.',
          severity: 'warning',
          email: user.email,
          userId: user.id,
          name: profile?.name || 'Customer',
        }),
      );
    }

    return { message: 'Password has been reset successfully. Please log in with your new password.' };
  },
});
