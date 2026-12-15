import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { GetMyProfileUseCase } from '../../../application/use-cases/GetMyProfile.js';
import type { UpdateMyProfileUseCase } from '../../../application/use-cases/UpdateMyProfile.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

export interface UserControllerDependencies {
  getMyProfile: GetMyProfileUseCase;
  updateMyProfile: UpdateMyProfileUseCase;
}

export interface UserController {
  getMe(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateMe(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createUserController = ({
  getMyProfile,
  updateMyProfile,
}: UserControllerDependencies): UserController => ({
  async getMe(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const profile = await getMyProfile(userId);
      res.status(200).json({ success: true, user: profile });
    } catch (err) {
      next(err);
    }
  },

  async updateMe(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required.');
      const { name, phone_number, address, avatar_url } = req.body || {};
      const updated = await updateMyProfile({
        userId,
        name,
        phone_number,
        address,
        avatar_url,
      });
      res.status(200).json({
        success: true,
        message: 'Profile updated successfully',
        user: updated,
      });
    } catch (err) {
      next(err);
    }
  },
});
