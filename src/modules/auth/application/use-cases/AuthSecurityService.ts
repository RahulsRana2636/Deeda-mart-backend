import crypto from 'node:crypto';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import type { ITokenService } from '../../../../infrastructure/auth/TokenService.js';
import { config } from '../../../../config/env.config.js';

export const parseDeviceLabel = (userAgent?: string | null): string => {
  if (!userAgent) return 'Unknown Device';
  const ua = userAgent.toLowerCase();

  let browser = 'Browser';
  if (ua.includes('edg/')) browser = 'Edge';
  else if (ua.includes('chrome/') && !ua.includes('edg/')) browser = 'Chrome';
  else if (ua.includes('firefox/')) browser = 'Firefox';
  else if (ua.includes('safari/') && !ua.includes('chrome/')) browser = 'Safari';
  else if (ua.includes('postman') || ua.includes('curl') || ua.includes('axios')) browser = 'API Client';

  let os = 'Unknown OS';
  if (ua.includes('windows')) os = 'Windows';
  else if (ua.includes('mac os') || ua.includes('macintosh')) os = 'macOS';
  else if (ua.includes('android')) os = 'Android';
  else if (ua.includes('iphone') || ua.includes('ipad')) os = 'iOS';
  else if (ua.includes('linux')) os = 'Linux';

  return `${browser} on ${os}`;
};

export const createSessionAndTokens = async (params: {
  userId: string;
  role: string;
  emailVerified?: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
  tokenService: ITokenService;
  authSecurityRepository?: AuthSecurityRepository;
}): Promise<{ accessToken: string; refreshToken?: string; sessionId?: string; deviceLabel: string }> => {
  const deviceLabel = parseDeviceLabel(params.userAgent);

  if (!params.authSecurityRepository) {
    const accessToken = params.tokenService.generateToken(
      {
        id: params.userId,
        role: params.role,
        emailVerified: params.emailVerified,
        tokenType: 'access',
      },
      config.ACCESS_TOKEN_TTL,
    );
    return { accessToken, deviceLabel };
  }

  const refreshToken = params.tokenService.generateOpaqueToken(48);
  const refreshTokenHash = params.tokenService.hashToken(refreshToken);
  const tokenFamilyId = crypto.randomUUID();
  const expiresAt = new Date(
    Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  );

  const session = await params.authSecurityRepository.createSession({
    userId: params.userId,
    refreshTokenHash,
    tokenFamilyId,
    userAgent: params.userAgent ?? null,
    ipAddress: params.ipAddress ?? null,
    deviceLabel,
    expiresAt,
  });

  const accessToken = params.tokenService.generateToken(
    {
      id: params.userId,
      role: params.role,
      sessionId: session.id,
      emailVerified: params.emailVerified,
      tokenType: 'access',
    },
    config.ACCESS_TOKEN_TTL,
  );

  return {
    accessToken,
    refreshToken,
    sessionId: session.id,
    deviceLabel,
  };
};
