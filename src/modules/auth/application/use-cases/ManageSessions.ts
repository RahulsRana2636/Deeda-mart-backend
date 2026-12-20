import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import { NotFoundError, UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export const createManageSessionsUseCases = (authSecurityRepository: AuthSecurityRepository) => ({
  async listActiveSessions(userId: string, currentSessionId?: string) {
    if (!userId) throw new UnauthorizedError('Authentication required.');
    const sessions = await authSecurityRepository.listActiveSessions(userId);
    return sessions.map((s) => ({
      id: s.id,
      deviceLabel: s.deviceLabel || 'Unknown Device',
      ipAddress: s.ipAddress,
      lastActiveAt: s.lastActiveAt,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      isCurrent: Boolean(currentSessionId && s.id === currentSessionId),
    }));
  },

  async revokeSession(params: {
    userId: string;
    sessionId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ revoked: boolean }> {
    const revoked = await authSecurityRepository.revokeSessionById(
      params.sessionId,
      params.userId,
      'user_revoked',
    );
    if (!revoked) {
      throw new NotFoundError('Active session not found.');
    }
    await authSecurityRepository.recordAuditLog({
      actorId: params.userId,
      targetUserId: params.userId,
      eventType: 'SESSION_REVOKED',
      severity: 'info',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: { sessionId: params.sessionId },
    });
    return { revoked: true };
  },

  async revokeOtherSessions(params: {
    userId: string;
    currentSessionId?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ revokedCount: number }> {
    let revokedCount = 0;
    if (params.currentSessionId) {
      revokedCount = await authSecurityRepository.revokeOtherSessions(
        params.userId,
        params.currentSessionId,
        'user_revoked_others',
      );
    } else {
      await authSecurityRepository.revokeAllUserSessions(params.userId, 'user_revoked_all');
    }
    await authSecurityRepository.recordAuditLog({
      actorId: params.userId,
      targetUserId: params.userId,
      eventType: 'OTHER_SESSIONS_REVOKED',
      severity: 'info',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: { revokedCount },
    });
    return { revokedCount };
  },

  async getLoginHistory(userId: string, limit = 20) {
    if (!userId) throw new UnauthorizedError('Authentication required.');
    return authSecurityRepository.listLoginHistory(userId, limit);
  },
});
