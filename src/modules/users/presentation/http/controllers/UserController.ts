import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { GetMyProfileUseCase } from '../../../application/use-cases/GetMyProfile.js';
import type { UpdateMyProfileUseCase } from '../../../application/use-cases/UpdateMyProfile.js';
import type { UserRepository } from '../../../application/ports/UserRepository.js';
import type { IPasswordHashPort } from '../../../../auth/application/ports/AuthPorts.js';
import type { AuthSecurityRepository } from '../../../../auth/application/ports/AuthSecurityRepository.js';
import type { IEventBus } from '../../../../../infrastructure/messaging/EventBus.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../../notifications/domain/events/NotificationEvents.js';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../../shared/errors/DomainErrors.js';

export interface UserControllerDependencies {
  getMyProfile: GetMyProfileUseCase;
  updateMyProfile: UpdateMyProfileUseCase;
  userRepository?: UserRepository;
  passwordHasher?: IPasswordHashPort;
  authSecurityRepository?: AuthSecurityRepository;
  eventBus?: IEventBus;
}

export interface UserController {
  getMe(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updateMe(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  changePassword(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  deactivateAccount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createUserController = ({
  getMyProfile,
  updateMyProfile,
  userRepository,
  passwordHasher,
  authSecurityRepository,
  eventBus,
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

  async changePassword(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId || !userRepository || !passwordHasher) {
        throw new UnauthorizedError('Authentication required.');
      }

      const { currentPassword, newPassword } = req.body || {};
      const user = await userRepository.findById(userId);
      if (!user) throw new NotFoundError('User not found.');
      if (!user.password) {
        throw new ValidationError(
          'This account uses Google Sign-In and has no local password. Use Forgot Password to set one.',
        );
      }

      const isCurrentValid = await passwordHasher.compare(currentPassword, user.password);
      if (!isCurrentValid) {
        throw new ValidationError('Current password is incorrect.');
      }

      const isSame = await passwordHasher.compare(newPassword, user.password);
      if (isSame) {
        throw new ValidationError('New password must be different from your current password.');
      }

      const hashed = await passwordHasher.hash(newPassword, 10);
      await userRepository.updatePassword?.(userId, hashed);

      if (authSecurityRepository) {
        if (req.user?.sessionId) {
          await authSecurityRepository.revokeOtherSessions(
            userId,
            req.user.sessionId,
            'password_changed',
          );
        } else {
          await authSecurityRepository.revokeAllUserSessions(userId, 'password_changed');
        }
        await authSecurityRepository.recordAuditLog({
          actorId: userId,
          targetUserId: userId,
          eventType: 'PASSWORD_CHANGED',
          severity: 'warning',
          ipAddress: req.ip || null,
          userAgent: req.get('user-agent') || null,
        });
      }

      const profile = await userRepository.findProfileById(userId);
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SECURITY_ALERT, {
          title: 'Your Deeda-Mart password was changed',
          message:
            'Your account password was changed and other active sessions were signed out. If you did not make this change, reset your password immediately.',
          severity: 'warning',
          email: user.email,
          userId: user.id,
          name: profile?.name || 'Customer',
        }),
      );

      res.status(200).json({
        success: true,
        message: 'Password changed successfully. Other active sessions have been signed out.',
      });
    } catch (err) {
      next(err);
    }
  },

  async deactivateAccount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId || !userRepository || !passwordHasher) {
        throw new UnauthorizedError('Authentication required.');
      }

      const { password, reason, confirmText } = req.body || {};
      const user = await userRepository.findById(userId);
      if (!user) throw new NotFoundError('User not found.');

      if (user.password) {
        if (!password) {
          throw new ValidationError('Please enter your password to confirm account deactivation.');
        }
        const ok = await passwordHasher.compare(password, user.password);
        if (!ok) {
          throw new ValidationError('Password is incorrect.');
        }
      } else if (confirmText !== 'DEACTIVATE') {
        throw new ValidationError('Please type DEACTIVATE to confirm account deactivation.');
      }

      await userRepository.deactivateAccount?.(userId, reason || null);
      if (authSecurityRepository) {
        await authSecurityRepository.revokeAllUserSessions(userId, 'account_deactivated');
        await authSecurityRepository.recordAuditLog({
          actorId: userId,
          targetUserId: userId,
          eventType: 'ACCOUNT_DEACTIVATED',
          severity: 'warning',
          ipAddress: req.ip || null,
          userAgent: req.get('user-agent') || null,
          metadata: { reason: reason || null },
        });
      }

      const profile = await userRepository.findProfileById(userId);
      eventBus?.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.SECURITY_ALERT, {
          title: 'Your Deeda-Mart account has been deactivated',
          message:
            'Your account has been deactivated and all active sessions have been signed out. Contact support if you wish to reactivate your account.',
          severity: 'info',
          email: user.email,
          userId: user.id,
          name: profile?.name || 'Customer',
        }),
      );

      res.clearCookie('dm_access_token', { path: '/' });
      res.clearCookie('token', { path: '/' });
      res.clearCookie('dm_refresh_token', { path: '/api/auth' });

      res.status(200).json({
        success: true,
        message: 'Your account has been deactivated.',
      });
    } catch (err) {
      next(err);
    }
  },
});
