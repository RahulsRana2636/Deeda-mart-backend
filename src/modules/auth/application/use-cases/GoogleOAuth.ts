import crypto from 'node:crypto';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import type { UserRepository } from '../../../users/application/ports/UserRepository.js';
import type { AuthSecurityRepository } from '../ports/AuthSecurityRepository.js';
import type { ITokenService } from '../../../../infrastructure/auth/TokenService.js';
import type { RegisterReferralPort } from './RegisterUser.js';
import { createSessionAndTokens, parseDeviceLabel } from './AuthSecurityService.js';
import { config } from '../../../../config/env.config.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface GoogleOAuthDependencies {
  userRepository: UserRepository;
  authSecurityRepository: AuthSecurityRepository;
  tokenService: ITokenService;
  referralPort?: RegisterReferralPort;
  eventBus?: IEventBus;
}

const createOAuthClient = (): OAuth2Client => {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) {
    throw new ValidationError('Google OAuth is not configured on this server.');
  }
  return new OAuth2Client(
    config.GOOGLE_CLIENT_ID,
    config.GOOGLE_CLIENT_SECRET,
    config.GOOGLE_CALLBACK_URL,
  );
};

export const createGoogleOAuthUseCases = ({
  userRepository,
  authSecurityRepository,
  tokenService,
  referralPort,
  eventBus,
}: GoogleOAuthDependencies) => ({
  generateAuthChallenge(): {
    url: string;
    state: string;
    codeVerifier: string;
  } {
    const client = createOAuthClient();
    const state = crypto.randomBytes(24).toString('hex');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    const url = client.generateAuthUrl({
      access_type: 'offline',
      scope: ['openid', 'email', 'profile'],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
      prompt: 'select_account',
    });

    return { url, state, codeVerifier };
  },

  async handleCallback(params: {
    code: string;
    state: string;
    expectedState?: string;
    codeVerifier?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    if (!params.code || !params.state || !params.expectedState || !params.codeVerifier) {
      throw new UnauthorizedError('Invalid or expired Google OAuth state.');
    }

    const bufState = Buffer.from(params.state);
    const bufExpected = Buffer.from(params.expectedState);
    if (bufState.length !== bufExpected.length || !crypto.timingSafeEqual(bufState, bufExpected)) {
      throw new UnauthorizedError('OAuth state mismatch. Please try signing in again.');
    }

    const client = createOAuthClient();
    const { tokens } = await client.getToken({
      code: params.code,
      codeVerifier: params.codeVerifier,
      redirect_uri: config.GOOGLE_CALLBACK_URL,
    });

    if (!tokens.id_token) {
      throw new UnauthorizedError('Google did not return an ID token.');
    }

    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: config.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();

    if (!payload?.sub || !payload.email) {
      throw new UnauthorizedError('Google account did not provide a valid email.');
    }
    if (!payload.email_verified) {
      throw new ForbiddenError('Your Google account email must be verified to sign in.');
    }

    const email = payload.email.trim().toLowerCase();
    const deviceLabel = parseDeviceLabel(params.userAgent);

    let oauthLink = await authSecurityRepository.findOAuthAccount('google', payload.sub);
    let user = oauthLink ? await userRepository.findById(oauthLink.userId) : null;

    if (!user) {
      user = await userRepository.findByEmail(email);
      if (user) {
        // Link verified Google account to existing user
        oauthLink = await authSecurityRepository.linkOAuthAccount({
          userId: user.id,
          provider: 'google',
          providerUserId: payload.sub,
          email,
        });
        if (!user.emailVerified) {
          await userRepository.markEmailVerified?.(user.id);
        }
        await authSecurityRepository.recordAuditLog({
          actorId: user.id,
          targetUserId: user.id,
          eventType: 'GOOGLE_ACCOUNT_LINKED',
          severity: 'info',
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
      } else {
        // Create new user + profile
        user = await userRepository.createUser({
          email,
          password: null,
          role: 'user',
          email_verified: true,
          email_verified_at: new Date().toISOString(),
        });
        await userRepository.createProfile({
          id: user.id,
          name: payload.name || email.split('@')[0],
          avatar_url: payload.picture || undefined,
        });
        if (referralPort) {
          await referralPort.ensureAccount(user.id).catch(() => {});
        }
        await authSecurityRepository.linkOAuthAccount({
          userId: user.id,
          provider: 'google',
          providerUserId: payload.sub,
          email,
        });
        eventBus?.publishAsync(
          createDomainEvent(NOTIFICATION_EVENTS.USER_REGISTERED, {
            userId: user.id,
            email: user.email,
            name: payload.name || 'Customer',
            role: user.role,
          }),
        );
      }
    }

    if (user.status && user.status !== 'active') {
      await authSecurityRepository.recordLoginHistory({
        userId: user.id,
        emailAttempted: email,
        provider: 'google',
        status: 'blocked',
        failureReason: `account_${user.status}`,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        deviceLabel,
      });
      throw new ForbiddenError(`Your account has been ${user.status}.`);
    }

    const seenBefore = await authSecurityRepository.hasSeenDeviceBefore(user.id, deviceLabel);
    await authSecurityRepository.recordLoginHistory({
      userId: user.id,
      emailAttempted: email,
      provider: 'google',
      status: 'success',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      deviceLabel,
      isNewDevice: !seenBefore,
    });

    await userRepository.updateLastLogin?.(user.id).catch(() => {});

    const sessionTokens = await createSessionAndTokens({
      userId: user.id,
      role: user.role,
      emailVerified: true,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      tokenService,
      authSecurityRepository,
    });

    return {
      accessToken: sessionTokens.accessToken,
      refreshToken: sessionTokens.refreshToken,
      sessionId: sessionTokens.sessionId,
      userId: user.id,
    };
  },
});
