import type { UserRepository } from '../../../users/application/ports/UserRepository.js';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import type { ITokenService } from '../../../../infrastructure/auth/TokenService.js';
import { config } from '../../../../config/env.config.js';
import { ForbiddenError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface RefreshSessionDependencies {
  userRepository: UserRepository;
  authSecurityRepository: AuthSecurityRepository;
  tokenService: ITokenService;
}

export const createRefreshSessionUseCase =
  ({ userRepository, authSecurityRepository, tokenService }: RefreshSessionDependencies) =>
  async (params: {
    refreshToken: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    sessionId: string;
    user: { id: string; email: string; role: string; email_verified: boolean };
  }> => {
    if (!params.refreshToken) {
      throw new UnauthorizedError('Refresh token is missing. Please log in again.');
    }

    const tokenHash = tokenService.hashToken(params.refreshToken);
    const session = await authSecurityRepository.findSessionByRefreshHash(tokenHash);

    if (!session) {
      throw new UnauthorizedError('Your session has expired. Please log in again.');
    }

    // Reuse detection: if a rotated/revoked token is replayed, revoke the entire token family
    if (session.revokedAt) {
      await authSecurityRepository.revokeSessionFamily(
        session.tokenFamilyId,
        'refresh_token_reuse_detected',
      );
      await authSecurityRepository.recordAuditLog({
        actorId: session.userId,
        targetUserId: session.userId,
        eventType: 'REFRESH_TOKEN_REUSE_DETECTED',
        severity: 'critical',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        metadata: { sessionId: session.id, tokenFamilyId: session.tokenFamilyId },
      });
      throw new UnauthorizedError('Security alert: session invalidated. Please log in again.');
    }

    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      await authSecurityRepository.revokeSessionById(session.id, session.userId, 'expired');
      throw new UnauthorizedError('Your session has expired. Please log in again.');
    }

    const user = await userRepository.findById(session.userId);
    if (!user) {
      throw new UnauthorizedError('User account not found.');
    }

    if (user.status && user.status !== 'active') {
      await authSecurityRepository.revokeAllUserSessions(user.id, `account_${user.status}`);
      throw new ForbiddenError(`Your account has been ${user.status}.`);
    }

    const newRefreshToken = tokenService.generateOpaqueToken(48);
    const newRefreshHash = tokenService.hashToken(newRefreshToken);
    const newExpiresAt = new Date(
      Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const rotated = await authSecurityRepository.rotateSessionRefreshToken({
      sessionId: session.id,
      newRefreshTokenHash: newRefreshHash,
      newExpiresAt,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    const accessToken = tokenService.generateToken(
      {
        id: user.id,
        role: user.role,
        sessionId: rotated.id,
        emailVerified: Boolean(user.emailVerified),
        tokenType: 'access',
      },
      config.ACCESS_TOKEN_TTL,
    );

    return {
      accessToken,
      refreshToken: newRefreshToken,
      sessionId: rotated.id,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        email_verified: Boolean(user.emailVerified),
      },
    };
  };
