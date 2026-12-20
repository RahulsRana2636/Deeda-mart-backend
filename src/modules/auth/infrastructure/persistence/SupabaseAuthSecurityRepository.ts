import { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../../../../shared/errors/AppError.js';
import type {
  AuthSecurityRepository,
  LoginHistoryRecord,
  OAuthAccountRecord,
  SecurityAuditLogInput,
  UserSessionRecord,
  VerificationTokenRecord,
} from '../../application/ports/AuthSecurityRepository.js';

const toSession = (raw: any): UserSessionRecord => ({
  id: raw.id,
  userId: raw.user_id,
  refreshTokenHash: raw.refresh_token_hash,
  tokenFamilyId: raw.token_family_id,
  userAgent: raw.user_agent ?? null,
  ipAddress: raw.ip_address ?? null,
  deviceLabel: raw.device_label ?? null,
  lastActiveAt: raw.last_active_at,
  expiresAt: raw.expires_at,
  revokedAt: raw.revoked_at ?? null,
  revokedReason: raw.revoked_reason ?? null,
  createdAt: raw.created_at,
});

const toLoginHistory = (raw: any): LoginHistoryRecord => ({
  id: raw.id,
  userId: raw.user_id ?? null,
  emailAttempted: raw.email_attempted,
  provider: raw.provider,
  status: raw.status,
  failureReason: raw.failure_reason ?? null,
  ipAddress: raw.ip_address ?? null,
  userAgent: raw.user_agent ?? null,
  deviceLabel: raw.device_label ?? null,
  isNewDevice: Boolean(raw.is_new_device),
  createdAt: raw.created_at,
});

const toVerificationToken = (raw: any): VerificationTokenRecord => ({
  id: raw.id,
  userId: raw.user_id,
  tokenHash: raw.token_hash,
  expiresAt: raw.expires_at,
  usedAt: raw.used_at ?? null,
  createdAt: raw.created_at,
});

export const createSupabaseAuthSecurityRepository = (
  supabase: SupabaseClient,
): AuthSecurityRepository => ({
  async createEmailVerificationToken(userId, tokenHash, expiresAt) {
    // Invalidate unused prior tokens for this user
    await supabase
      .from('email_verification_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('used_at', null);

    const { error } = await supabase.from('email_verification_tokens').insert([{
      user_id: userId,
      token_hash: tokenHash,
      expires_at: expiresAt.toISOString(),
    }]);
    if (error) throw new AppError(`Failed to create verification token: ${error.message}`, 500);
  },

  async getLatestEmailVerificationToken(userId) {
    const { data, error } = await supabase
      .from('email_verification_tokens')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new AppError(`Failed to fetch verification token: ${error.message}`, 500);
    return data ? toVerificationToken(data) : null;
  },

  async findValidEmailVerificationToken(tokenHash) {
    const { data, error } = await supabase
      .from('email_verification_tokens')
      .select('*')
      .eq('token_hash', tokenHash)
      .is('used_at', null)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (error) throw new AppError(`Failed to lookup verification token: ${error.message}`, 500);
    return data ? toVerificationToken(data) : null;
  },

  async markEmailVerificationTokenUsed(tokenId) {
    const { error } = await supabase
      .from('email_verification_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('id', tokenId);
    if (error) throw new AppError(`Failed to mark verification token used: ${error.message}`, 500);
  },

  async createPasswordResetToken(userId, tokenHash, expiresAt, ipAddress) {
    await supabase
      .from('password_reset_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('used_at', null);

    const { error } = await supabase.from('password_reset_tokens').insert([{
      user_id: userId,
      token_hash: tokenHash,
      expires_at: expiresAt.toISOString(),
      ip_address: ipAddress ?? null,
    }]);
    if (error) throw new AppError(`Failed to create password reset token: ${error.message}`, 500);
  },

  async findValidPasswordResetToken(tokenHash) {
    const { data, error } = await supabase
      .from('password_reset_tokens')
      .select('*')
      .eq('token_hash', tokenHash)
      .is('used_at', null)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (error) throw new AppError(`Failed to lookup password reset token: ${error.message}`, 500);
    return data ? toVerificationToken(data) : null;
  },

  async markPasswordResetTokenUsed(tokenId) {
    const { error } = await supabase
      .from('password_reset_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('id', tokenId);
    if (error) throw new AppError(`Failed to mark password reset token used: ${error.message}`, 500);
  },

  async createSession(params) {
    const { data, error } = await supabase
      .from('user_sessions')
      .insert([{
        user_id: params.userId,
        refresh_token_hash: params.refreshTokenHash,
        token_family_id: params.tokenFamilyId,
        user_agent: params.userAgent ?? null,
        ip_address: params.ipAddress ?? null,
        device_label: params.deviceLabel ?? null,
        expires_at: params.expiresAt.toISOString(),
      }])
      .select()
      .single();
    if (error) throw new AppError(`Failed to create user session: ${error.message}`, 500);
    return toSession(data);
  },

  async findSessionByRefreshHash(refreshTokenHash) {
    const { data, error } = await supabase
      .from('user_sessions')
      .select('*')
      .eq('refresh_token_hash', refreshTokenHash)
      .maybeSingle();
    if (error) throw new AppError(`Failed to find user session: ${error.message}`, 500);
    return data ? toSession(data) : null;
  },

  async rotateSessionRefreshToken(params) {
    const { data, error } = await supabase
      .from('user_sessions')
      .update({
        refresh_token_hash: params.newRefreshTokenHash,
        expires_at: params.newExpiresAt.toISOString(),
        last_active_at: new Date().toISOString(),
        ...(params.ipAddress !== undefined ? { ip_address: params.ipAddress } : {}),
        ...(params.userAgent !== undefined ? { user_agent: params.userAgent } : {}),
      })
      .eq('id', params.sessionId)
      .select()
      .single();
    if (error) throw new AppError(`Failed to rotate session token: ${error.message}`, 500);
    return toSession(data);
  },

  async revokeSessionById(sessionId, userId, reason) {
    const { data, error } = await supabase
      .from('user_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: reason })
      .eq('id', sessionId)
      .eq('user_id', userId)
      .is('revoked_at', null)
      .select('id');
    if (error) throw new AppError(`Failed to revoke session: ${error.message}`, 500);
    return Array.isArray(data) && data.length > 0;
  },

  async revokeSessionFamily(tokenFamilyId, reason) {
    const { error } = await supabase
      .from('user_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: reason })
      .eq('token_family_id', tokenFamilyId)
      .is('revoked_at', null);
    if (error) throw new AppError(`Failed to revoke session family: ${error.message}`, 500);
  },

  async revokeOtherSessions(userId, currentSessionId, reason) {
    const { data, error } = await supabase
      .from('user_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: reason })
      .eq('user_id', userId)
      .neq('id', currentSessionId)
      .is('revoked_at', null)
      .select('id');
    if (error) throw new AppError(`Failed to revoke other sessions: ${error.message}`, 500);
    return Array.isArray(data) ? data.length : 0;
  },

  async revokeAllUserSessions(userId, reason) {
    const { error } = await supabase
      .from('user_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: reason })
      .eq('user_id', userId)
      .is('revoked_at', null);
    if (error) throw new AppError(`Failed to revoke all user sessions: ${error.message}`, 500);
  },

  async listActiveSessions(userId) {
    const { data, error } = await supabase
      .from('user_sessions')
      .select('*')
      .eq('user_id', userId)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('last_active_at', { ascending: false });
    if (error) throw new AppError(`Failed to list active sessions: ${error.message}`, 500);
    return (data || []).map(toSession);
  },

  async recordLoginHistory(params) {
    const { error } = await supabase.from('login_history').insert([{
      user_id: params.userId,
      email_attempted: params.emailAttempted,
      provider: params.provider,
      status: params.status,
      failure_reason: params.failureReason ?? null,
      ip_address: params.ipAddress ?? null,
      user_agent: params.userAgent ?? null,
      device_label: params.deviceLabel ?? null,
      is_new_device: Boolean(params.isNewDevice),
    }]);
    if (error) {
      // Non-fatal: do not break auth flow if history insert fails
      console.warn('[AuthSecurityRepository] Failed to record login history:', error.message);
    }
  },

  async hasSeenDeviceBefore(userId, deviceLabel) {
    const { count, error } = await supabase
      .from('login_history')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'success')
      .eq('device_label', deviceLabel);
    if (error) return true;
    return (count || 0) > 0;
  },

  async listLoginHistory(userId, limit = 20) {
    const { data, error } = await supabase
      .from('login_history')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(Math.min(100, Math.max(1, limit)));
    if (error) throw new AppError(`Failed to list login history: ${error.message}`, 500);
    return (data || []).map(toLoginHistory);
  },

  async findOAuthAccount(provider, providerUserId) {
    const { data, error } = await supabase
      .from('user_oauth_accounts')
      .select('*')
      .eq('provider', provider)
      .eq('provider_user_id', providerUserId)
      .maybeSingle();
    if (error) throw new AppError(`Failed to find OAuth account: ${error.message}`, 500);
    if (!data) return null;
    return {
      id: data.id,
      userId: data.user_id,
      provider: data.provider,
      providerUserId: data.provider_user_id,
      email: data.email,
      createdAt: data.created_at,
    };
  },

  async listOAuthAccountsByUser(userId) {
    const { data, error } = await supabase
      .from('user_oauth_accounts')
      .select('*')
      .eq('user_id', userId);
    if (error) throw new AppError(`Failed to list OAuth accounts: ${error.message}`, 500);
    return (data || []).map((row: any): OAuthAccountRecord => ({
      id: row.id,
      userId: row.user_id,
      provider: row.provider,
      providerUserId: row.provider_user_id,
      email: row.email,
      createdAt: row.created_at,
    }));
  },

  async linkOAuthAccount(params) {
    const { data, error } = await supabase
      .from('user_oauth_accounts')
      .upsert(
        [{
          user_id: params.userId,
          provider: params.provider,
          provider_user_id: params.providerUserId,
          email: params.email,
          updated_at: new Date().toISOString(),
        }],
        { onConflict: 'provider,provider_user_id' },
      )
      .select()
      .single();
    if (error) throw new AppError(`Failed to link OAuth account: ${error.message}`, 500);
    return {
      id: data.id,
      userId: data.user_id,
      provider: data.provider,
      providerUserId: data.provider_user_id,
      email: data.email,
      createdAt: data.created_at,
    };
  },

  async unlinkOAuthAccount(userId, provider) {
    const { data, error } = await supabase
      .from('user_oauth_accounts')
      .delete()
      .eq('user_id', userId)
      .eq('provider', provider)
      .select('id');
    if (error) throw new AppError(`Failed to unlink OAuth account: ${error.message}`, 500);
    return Array.isArray(data) && data.length > 0;
  },

  async recordAuditLog(input: SecurityAuditLogInput) {
    const { error } = await supabase.from('security_audit_logs').insert([{
      actor_id: input.actorId ?? null,
      target_user_id: input.targetUserId ?? null,
      event_type: input.eventType,
      severity: input.severity,
      ip_address: input.ipAddress ?? null,
      user_agent: input.userAgent ?? null,
      metadata: input.metadata || {},
    }]);
    if (error) {
      console.warn('[AuthSecurityRepository] Failed to record security audit log:', error.message);
    }
  },

  async listSecurityAuditLogs(params) {
    let query = supabase
      .from('security_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.min(100, Math.max(1, params.limit || 50)));

    if (params.userId) {
      query = query.eq('target_user_id', params.userId);
    }
    if (params.eventType) {
      query = query.eq('event_type', params.eventType);
    }

    const { data, error } = await query;
    if (error) throw new AppError(`Failed to list security audit logs: ${error.message}`, 500);
    return (data || []).map((row: any) => ({
      id: row.id,
      actorId: row.actor_id ?? null,
      targetUserId: row.target_user_id ?? null,
      eventType: row.event_type,
      severity: row.severity,
      ipAddress: row.ip_address ?? null,
      userAgent: row.user_agent ?? null,
      metadata: row.metadata || {},
      createdAt: row.created_at,
    }));
  },
});
