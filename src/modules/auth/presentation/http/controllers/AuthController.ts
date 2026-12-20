import { Request, Response, NextFunction } from 'express';
import { RegisterInputDTO, LoginInputDTO } from '../../../application/dto/AuthDTO.js';
import { RequestWithUser } from '../middleware/authMiddleware.js';
import { config } from '../../../../../config/env.config.js';
import { tokenService } from '../../../../../infrastructure/auth/TokenService.js';
import { issueCsrfTokenCookie, CSRF_COOKIE_NAME } from '../../../../../shared/http/securityMiddleware.js';
import type { AuthSecurityRepository } from '../../../application/ports/AuthSecurityRepository.js';

export interface AuthControllerDependencies {
  registerUser: (dto: RegisterInputDTO) => Promise<any>;
  loginUser: (dto: LoginInputDTO) => Promise<any>;
  getCurrentUser: (userId: string) => Promise<any>;
  authSecurityRepository?: AuthSecurityRepository;
  refreshSession?: (params: {
    refreshToken: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) => Promise<any>;
  verifyEmailUseCases?: {
    requestVerification: (params: {
      userId: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }) => Promise<any>;
    confirmVerification: (params: {
      token: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }) => Promise<any>;
  };
  passwordResetUseCases?: {
    requestPasswordReset: (params: {
      email: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }) => Promise<any>;
    confirmPasswordReset: (params: {
      token: string;
      newPassword: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }) => Promise<any>;
  };
  googleOAuthUseCases?: {
    generateAuthChallenge: () => { url: string; state: string; codeVerifier: string };
    handleCallback: (params: {
      code: string;
      state: string;
      expectedState?: string;
      codeVerifier?: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }) => Promise<any>;
  };
  manageSessionsUseCases?: {
    listActiveSessions: (userId: string, currentSessionId?: string) => Promise<any>;
    revokeSession: (params: {
      userId: string;
      sessionId: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }) => Promise<any>;
    revokeOtherSessions: (params: {
      userId: string;
      currentSessionId?: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }) => Promise<any>;
    getLoginHistory: (userId: string, limit?: number) => Promise<any>;
  };
}

export interface AuthController {
  register: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  login: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  refresh: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getCsrfToken: (req: Request, res: Response) => void;
  getMe: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getSocketToken: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  logout: (req: RequestWithUser, res: Response) => Promise<void>;
  requestEmailVerification: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  confirmEmailVerification: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  forgotPassword: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  resetPassword: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  googleAuthStart: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  googleAuthCallback: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  listSessions: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  revokeSession: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  revokeOtherSessions: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getLoginHistory: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
}

const getAuthCookieOptions = (path = '/') => {
  const isProd = config.NODE_ENV === 'production';
  const sameSite = isProd ? config.COOKIE_SAME_SITE : 'lax';
  const secure = isProd || sameSite === 'none';
  return {
    httpOnly: true,
    secure,
    sameSite,
    path,
  } as const;
};

const getClientMeta = (req: Request) => ({
  ipAddress: req.ip || req.socket?.remoteAddress || null,
  userAgent:
    (typeof req.get === 'function' ? req.get('user-agent') : undefined) ||
    (typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : null),
});

const setSessionCookies = (res: Response, accessToken: string, refreshToken?: string) => {
  res.cookie('dm_access_token', accessToken, {
    ...getAuthCookieOptions('/'),
    maxAge: 15 * 60 * 1000,
  });
  // Backward-compatible legacy cookie name cleared/kept minimal if needed
  res.cookie('token', accessToken, {
    ...getAuthCookieOptions('/'),
    maxAge: 15 * 60 * 1000,
  });

  if (refreshToken) {
    res.cookie('dm_refresh_token', refreshToken, {
      ...getAuthCookieOptions('/api/auth'),
      maxAge: config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
  }

  issueCsrfTokenCookie(res);
};

const clearSessionCookies = (res: Response) => {
  res.clearCookie('dm_access_token', getAuthCookieOptions('/'));
  res.clearCookie('token', getAuthCookieOptions('/'));
  res.clearCookie('dm_refresh_token', getAuthCookieOptions('/api/auth'));
  res.clearCookie(CSRF_COOKIE_NAME, { ...getAuthCookieOptions('/'), httpOnly: false });
};

const sanitizeRedirectPath = (raw: unknown): string => {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed;
};

export const createAuthController = ({
  registerUser,
  loginUser,
  getCurrentUser,
  authSecurityRepository,
  refreshSession,
  verifyEmailUseCases,
  passwordResetUseCases,
  googleOAuthUseCases,
  manageSessionsUseCases,
}: AuthControllerDependencies): AuthController => ({
  register: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await registerUser(req.body);
      res.status(200).json({
        message: 'User registered successfully. Please check your email to verify your account.',
        user: result.user,
      });
    } catch (err) {
      next(err);
    }
  },

  login: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const meta = getClientMeta(req);
      const result = await loginUser({
        ...req.body,
        ...meta,
      });

      setSessionCookies(res, result.token, result.refreshToken);

      res.status(200).json({
        message: 'Login successful',
        user: result.user,
        token: result.token,
      });
    } catch (err) {
      next(err);
    }
  },

  refresh: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!refreshSession) {
        res.status(501).json({ message: 'Refresh token flow is not enabled.' });
        return;
      }

      const rawRefresh = req.cookies?.dm_refresh_token || req.body?.refreshToken;
      const meta = getClientMeta(req);
      const result = await refreshSession({
        refreshToken: rawRefresh,
        ...meta,
      });

      setSessionCookies(res, result.accessToken, result.refreshToken);

      res.status(200).json({
        message: 'Session refreshed',
        token: result.accessToken,
        user: result.user,
      });
    } catch (err) {
      clearSessionCookies(res);
      next(err);
    }
  },

  getCsrfToken: (req: Request, res: Response): void => {
    const token = issueCsrfTokenCookie(res, req.cookies?.[CSRF_COOKIE_NAME]);
    res.status(200).json({ csrfToken: token });
  },

  getMe: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      const user = await getCurrentUser(userId || '');
      issueCsrfTokenCookie(res, req.cookies?.[CSRF_COOKIE_NAME]);
      res.status(200).json({ user });
    } catch (err) {
      next(err);
    }
  },

  getSocketToken: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user?.id) {
        res.status(401).json({ message: 'You are not logged in. Please log in.' });
        return;
      }

      const token = tokenService.generateToken(
        { id: req.user.id, role: req.user.role, tokenType: 'socket' },
        '5m',
      );
      res.status(200).json({ token });
    } catch (err) {
      next(err);
    }
  },

  logout: async (req: RequestWithUser, res: Response): Promise<void> => {
    try {
      const rawRefresh = req.cookies?.dm_refresh_token;
      if (rawRefresh && authSecurityRepository) {
        const session = await authSecurityRepository.findSessionByRefreshHash(
          tokenService.hashToken(rawRefresh),
        );
        if (session) {
          await authSecurityRepository.revokeSessionById(session.id, session.userId, 'user_logout');
        }
      } else if (req.user?.id && req.user?.sessionId && authSecurityRepository) {
        await authSecurityRepository.revokeSessionById(
          req.user.sessionId,
          req.user.id,
          'user_logout',
        );
      }
    } catch {
      // Best-effort revocation; always clear cookies
    }
    clearSessionCookies(res);
    res.status(200).json({ message: 'Logged out successfully' });
  },

  requestEmailVerification: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!verifyEmailUseCases || !req.user?.id) {
        res.status(401).json({ message: 'Authentication required.' });
        return;
      }
      const result = await verifyEmailUseCases.requestVerification({
        userId: req.user.id,
        ...getClientMeta(req),
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  confirmEmailVerification: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!verifyEmailUseCases) {
        res.status(501).json({ message: 'Email verification is not enabled.' });
        return;
      }
      const token = (req.body?.token || req.query?.token || '') as string;
      const result = await verifyEmailUseCases.confirmVerification({
        token,
        ...getClientMeta(req),
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  forgotPassword: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!passwordResetUseCases) {
        res.status(501).json({ message: 'Password reset is not enabled.' });
        return;
      }
      const result = await passwordResetUseCases.requestPasswordReset({
        email: req.body.email,
        ...getClientMeta(req),
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  resetPassword: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!passwordResetUseCases) {
        res.status(501).json({ message: 'Password reset is not enabled.' });
        return;
      }
      const result = await passwordResetUseCases.confirmPasswordReset({
        token: req.body.token,
        newPassword: req.body.password,
        ...getClientMeta(req),
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },

  googleAuthStart: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!googleOAuthUseCases) {
        res.status(501).json({ message: 'Google OAuth is not enabled.' });
        return;
      }
      const { url, state, codeVerifier } = googleOAuthUseCases.generateAuthChallenge();
      const redirectTo = sanitizeRedirectPath(req.query.redirect);

      res.cookie(
        'dm_oauth_tx',
        JSON.stringify({ state, codeVerifier, redirectTo }),
        {
          ...getAuthCookieOptions('/api/auth/google'),
          maxAge: 10 * 60 * 1000,
        },
      );

      res.redirect(url);
    } catch (err) {
      next(err);
    }
  },

  googleAuthCallback: async (req: Request, res: Response): Promise<void> => {
    let redirectTo = '/';
    try {
      if (!googleOAuthUseCases) {
        res.redirect(`${config.FRONTEND_URL}/login?error=oauth_unavailable`);
        return;
      }

      const rawTx = req.cookies?.dm_oauth_tx;
      res.clearCookie('dm_oauth_tx', getAuthCookieOptions('/api/auth/google'));

      let parsedTx: { state?: string; codeVerifier?: string; redirectTo?: string } = {};
      if (rawTx) {
        try {
          parsedTx = JSON.parse(rawTx);
          redirectTo = sanitizeRedirectPath(parsedTx.redirectTo);
        } catch {
          parsedTx = {};
        }
      }

      if (req.query.error) {
        res.redirect(
          `${config.FRONTEND_URL}/auth/callback?error=${encodeURIComponent(String(req.query.error))}`,
        );
        return;
      }

      const result = await googleOAuthUseCases.handleCallback({
        code: String(req.query.code || ''),
        state: String(req.query.state || ''),
        expectedState: parsedTx.state,
        codeVerifier: parsedTx.codeVerifier,
        ...getClientMeta(req),
      });

      setSessionCookies(res, result.accessToken, result.refreshToken);
      res.redirect(
        `${config.FRONTEND_URL}/auth/callback?redirect=${encodeURIComponent(redirectTo)}`,
      );
    } catch (err: any) {
      const msg = err?.message || 'Google authentication failed';
      res.redirect(`${config.FRONTEND_URL}/auth/callback?error=${encodeURIComponent(msg)}`);
    }
  },

  listSessions: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!manageSessionsUseCases || !req.user?.id) {
        res.status(401).json({ message: 'Authentication required.' });
        return;
      }
      const sessions = await manageSessionsUseCases.listActiveSessions(
        req.user.id,
        req.user.sessionId,
      );
      res.status(200).json({ success: true, sessions });
    } catch (err) {
      next(err);
    }
  },

  revokeSession: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!manageSessionsUseCases || !req.user?.id) {
        res.status(401).json({ message: 'Authentication required.' });
        return;
      }
      const result = await manageSessionsUseCases.revokeSession({
        userId: req.user.id,
        sessionId: String(req.params.sessionId),
        ...getClientMeta(req),
      });
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },

  revokeOtherSessions: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!manageSessionsUseCases || !req.user?.id) {
        res.status(401).json({ message: 'Authentication required.' });
        return;
      }
      const result = await manageSessionsUseCases.revokeOtherSessions({
        userId: req.user.id,
        currentSessionId: req.user.sessionId,
        ...getClientMeta(req),
      });
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },

  getLoginHistory: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!manageSessionsUseCases || !req.user?.id) {
        res.status(401).json({ message: 'Authentication required.' });
        return;
      }
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const history = await manageSessionsUseCases.getLoginHistory(req.user.id, limit);
      res.status(200).json({ success: true, history });
    } catch (err) {
      next(err);
    }
  },
});
