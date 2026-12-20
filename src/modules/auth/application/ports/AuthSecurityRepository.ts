export interface UserSessionRecord {
  id: string;
  userId: string;
  refreshTokenHash: string;
  tokenFamilyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  deviceLabel: string | null;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  createdAt: string;
}

export interface LoginHistoryRecord {
  id: string;
  userId: string | null;
  emailAttempted: string;
  provider: 'password' | 'google';
  status: 'success' | 'failed' | 'blocked';
  failureReason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  deviceLabel: string | null;
  isNewDevice: boolean;
  createdAt: string;
}

export interface OAuthAccountRecord {
  id: string;
  userId: string;
  provider: 'google';
  providerUserId: string;
  email: string;
  createdAt: string;
}

export interface VerificationTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface SecurityAuditLogInput {
  actorId?: string | null;
  targetUserId?: string | null;
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuthSecurityRepository {
  // Email verification
  createEmailVerificationToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  getLatestEmailVerificationToken(userId: string): Promise<VerificationTokenRecord | null>;
  findValidEmailVerificationToken(tokenHash: string): Promise<VerificationTokenRecord | null>;
  markEmailVerificationTokenUsed(tokenId: string): Promise<void>;

  // Password reset
  createPasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    ipAddress?: string | null,
  ): Promise<void>;
  findValidPasswordResetToken(tokenHash: string): Promise<VerificationTokenRecord | null>;
  markPasswordResetTokenUsed(tokenId: string): Promise<void>;

  // Sessions
  createSession(params: {
    userId: string;
    refreshTokenHash: string;
    tokenFamilyId: string;
    userAgent?: string | null;
    ipAddress?: string | null;
    deviceLabel?: string | null;
    expiresAt: Date;
  }): Promise<UserSessionRecord>;
  findSessionByRefreshHash(refreshTokenHash: string): Promise<UserSessionRecord | null>;
  rotateSessionRefreshToken(params: {
    sessionId: string;
    newRefreshTokenHash: string;
    newExpiresAt: Date;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<UserSessionRecord>;
  revokeSessionById(sessionId: string, userId: string, reason: string): Promise<boolean>;
  revokeSessionFamily(tokenFamilyId: string, reason: string): Promise<void>;
  revokeOtherSessions(userId: string, currentSessionId: string, reason: string): Promise<number>;
  revokeAllUserSessions(userId: string, reason: string): Promise<void>;
  listActiveSessions(userId: string): Promise<UserSessionRecord[]>;

  // Login history
  recordLoginHistory(params: {
    userId: string | null;
    emailAttempted: string;
    provider: 'password' | 'google';
    status: 'success' | 'failed' | 'blocked';
    failureReason?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    deviceLabel?: string | null;
    isNewDevice?: boolean;
  }): Promise<void>;
  hasSeenDeviceBefore(userId: string, deviceLabel: string): Promise<boolean>;
  listLoginHistory(userId: string, limit?: number): Promise<LoginHistoryRecord[]>;

  // OAuth
  findOAuthAccount(provider: 'google', providerUserId: string): Promise<OAuthAccountRecord | null>;
  listOAuthAccountsByUser(userId: string): Promise<OAuthAccountRecord[]>;
  linkOAuthAccount(params: {
    userId: string;
    provider: 'google';
    providerUserId: string;
    email: string;
  }): Promise<OAuthAccountRecord>;
  unlinkOAuthAccount(userId: string, provider: 'google'): Promise<boolean>;

  // Security audit logs
  recordAuditLog(input: SecurityAuditLogInput): Promise<void>;
  listSecurityAuditLogs(params: {
    userId?: string;
    eventType?: string;
    limit?: number;
  }): Promise<Array<SecurityAuditLogInput & { id: string; createdAt: string }>>;
}
