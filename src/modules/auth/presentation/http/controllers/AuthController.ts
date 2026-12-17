import { Request, Response, NextFunction } from 'express';
import { RegisterInputDTO, LoginInputDTO } from '../../../application/dto/AuthDTO.js';
import { RequestWithUser } from '../middleware/authMiddleware.js';
import { config } from '../../../../../config/env.config.js';
import { tokenService } from '../../../../../infrastructure/auth/TokenService.js';

export interface AuthControllerDependencies {
  registerUser: (dto: RegisterInputDTO) => Promise<any>;
  loginUser: (dto: LoginInputDTO) => Promise<any>;
  getCurrentUser: (userId: string) => Promise<any>;
}

export interface AuthController {
  register: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  login: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getMe: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getSocketToken: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  logout: (req: Request, res: Response) => Promise<void>;
}

const getAuthCookieOptions = () => {
  const isProd = config.NODE_ENV === 'production';
  const sameSite = isProd ? config.COOKIE_SAME_SITE : 'lax';
  const secure = isProd || sameSite === 'none';
  return {
    httpOnly: true,
    secure,
    sameSite,
    path: '/',
  } as const;
};

export const createAuthController = ({
  registerUser,
  loginUser,
  getCurrentUser,
}: AuthControllerDependencies): AuthController => ({
  register: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await registerUser(req.body);
      res.status(200).json({
        message: 'User registered successfully',
        user: result.user,
      });
    } catch (err) {
      next(err);
    }
  },

  login: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await loginUser(req.body);

      res.cookie('token', result.token, {
        ...getAuthCookieOptions(),
        maxAge: 24 * 60 * 60 * 1000, // 1 day
      });

      res.status(200).json({
        message: 'Login successful',
        user: result.user,
        token: result.token,
      });
    } catch (err) {
      next(err);
    }
  },

  getMe: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      const user = await getCurrentUser(userId || '');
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
        { id: req.user.id, role: req.user.role },
        '5m',
      );
      res.status(200).json({ token });
    } catch (err) {
      next(err);
    }
  },

  logout: async (_req: Request, res: Response): Promise<void> => {
    res.clearCookie('token', getAuthCookieOptions());
    res.status(200).json({ message: 'Logged out successfully' });
  },
});
