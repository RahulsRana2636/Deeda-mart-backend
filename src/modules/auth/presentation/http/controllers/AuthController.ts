import { Request, Response, NextFunction } from 'express';
import { RegisterInputDTO, LoginInputDTO } from '../../../application/dto/AuthDTO.js';
import { RequestWithUser } from '../middleware/authMiddleware.js';
import { config } from '../../../../../config/env.config.js';

export interface AuthControllerDependencies {
  registerUser: (dto: RegisterInputDTO) => Promise<any>;
  loginUser: (dto: LoginInputDTO) => Promise<any>;
  getCurrentUser: (userId: string) => Promise<any>;
}

export interface AuthController {
  register: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  login: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getMe: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  logout: (req: Request, res: Response) => Promise<void>;
}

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

      const isProd = config.NODE_ENV === 'production';
      res.cookie('token', result.token, {
        httpOnly: true,
        secure: isProd,
        sameSite: isProd ? 'strict' : 'lax',
        path: '/',
        maxAge: 24 * 60 * 60 * 1000, // 1 day
      });

      res.status(200).json({
        message: 'Login successful',
        user: result.user,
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

  logout: async (_req: Request, res: Response): Promise<void> => {
    const isProd = config.NODE_ENV === 'production';
    res.clearCookie('token', {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'strict' : 'lax',
      path: '/',
    });
    res.status(200).json({ message: 'Logged out successfully' });
  },
});
