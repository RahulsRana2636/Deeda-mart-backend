import type { Request, Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { GetEmailLogsUseCase } from '../../../application/use-cases/GetEmailLogs.js';
import type { RetryEmailLogUseCase } from '../../../application/use-cases/RetryEmailLog.js';
import type { GetNotificationsUseCase } from '../../../application/use-cases/GetNotifications.js';
import type { GetUnreadNotificationCountUseCase } from '../../../application/use-cases/GetUnreadNotificationCount.js';
import type { MarkNotificationAsReadUseCase } from '../../../application/use-cases/MarkNotificationAsRead.js';
import type { MarkAllNotificationsAsReadUseCase } from '../../../application/use-cases/MarkAllNotificationsAsRead.js';
import type { GetNotificationPreferencesUseCase } from '../../../application/use-cases/GetNotificationPreferences.js';
import type { UpdateNotificationPreferenceUseCase } from '../../../application/use-cases/UpdateNotificationPreference.js';
import type { PublishPlatformAlertUseCase } from '../../../application/use-cases/PublishPlatformAlert.js';
import type { EmailStatus, RecipientRole } from '../../../domain/entities/EmailJob.js';
import type { NotificationCategory } from '../../../domain/entities/Notification.js';
import type { NotificationPreferenceUpdateInput } from '../../../application/dto/NotificationDTO.js';

export interface NotificationControllerDependencies {
  getEmailLogs: GetEmailLogsUseCase;
  retryEmailLog: RetryEmailLogUseCase;
  getNotifications?: GetNotificationsUseCase;
  getUnreadCount?: GetUnreadNotificationCountUseCase;
  markAsRead?: MarkNotificationAsReadUseCase;
  markAllAsRead?: MarkAllNotificationsAsReadUseCase;
  getPreferences?: GetNotificationPreferencesUseCase;
  updatePreferences?: UpdateNotificationPreferenceUseCase;
  publishPlatformAlert?: PublishPlatformAlertUseCase;
}

export interface NotificationController {
  getLogs(req: Request, res: Response, next: NextFunction): Promise<void>;
  retryLog(req: Request, res: Response, next: NextFunction): Promise<void>;
  getNotifications(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getUnreadCount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  markAsRead(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  markAllAsRead(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getPreferences(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  updatePreferences(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  publishPlatformAlert(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

const parseOptionalBoolean = (value: unknown): boolean | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return undefined;
};

export const createNotificationController = ({
  getEmailLogs,
  retryEmailLog,
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  getPreferences,
  updatePreferences,
  publishPlatformAlert,
}: NotificationControllerDependencies): NotificationController => ({
  async getLogs(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { page, limit, status, eventName, recipientEmail } = req.query;
      const result = await getEmailLogs({
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
        status: status ? (String(status) as EmailStatus) : undefined,
        eventName: eventName ? String(eventName) : undefined,
        recipientEmail: recipientEmail ? String(recipientEmail) : undefined,
      });

      res.status(200).json({
        success: true,
        data: result.logs,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: result.totalPages,
        },
      });
    } catch (error) {
      next(error);
    }
  },

  async retryLog(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const updated = await retryEmailLog(id || '');

      res.status(200).json({
        success: true,
        message: `Email retry processed (status: ${updated.status})`,
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  },

  async getNotifications(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!getNotifications) {
        res.status(501).json({ message: 'In-app notifications not configured' });
        return;
      }

      const { page, limit, category, isRead, role, search } = req.query;
      const result = await getNotifications({
        userId: req.user?.id || '',
        userRole: req.user?.role || 'user',
        role: role ? (String(role) as RecipientRole) : undefined,
        category: category ? (String(category) as NotificationCategory) : undefined,
        isRead: parseOptionalBoolean(isRead),
        search: search ? String(search) : undefined,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });

      res.status(200).json({
        success: true,
        data: result.notifications,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: result.totalPages,
        },
      });
    } catch (error) {
      next(error);
    }
  },

  async getUnreadCount(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!getUnreadCount) {
        res.status(501).json({ message: 'Unread count not configured' });
        return;
      }

      const { role } = req.query;
      const summary = await getUnreadCount({
        userId: req.user?.id || '',
        userRole: req.user?.role || 'user',
        role: role ? (String(role) as RecipientRole) : undefined,
      });

      res.status(200).json({
        success: true,
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  },

  async markAsRead(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!markAsRead) {
        res.status(501).json({ message: 'Mark-as-read not configured' });
        return;
      }

      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const updated = await markAsRead({
        notificationId: id || '',
        userId: req.user?.id || '',
        userRole: req.user?.role || 'user',
      });

      res.status(200).json({
        success: true,
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  },

  async markAllAsRead(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!markAllAsRead) {
        res.status(501).json({ message: 'Mark-all-read not configured' });
        return;
      }

      const role = req.body?.role || req.query?.role;
      const category = req.body?.category || req.query?.category;

      const result = await markAllAsRead({
        userId: req.user?.id || '',
        userRole: req.user?.role || 'user',
        role: role ? (String(role) as RecipientRole) : undefined,
        category: category ? (String(category) as NotificationCategory) : undefined,
      });

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },

  async getPreferences(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!getPreferences) {
        res.status(501).json({ message: 'Preferences not configured' });
        return;
      }

      const { role } = req.query;
      const preferences = await getPreferences({
        userId: req.user?.id || '',
        userRole: req.user?.role || 'user',
        role: role ? (String(role) as RecipientRole) : undefined,
      });

      res.status(200).json({
        success: true,
        data: preferences,
      });
    } catch (error) {
      next(error);
    }
  },

  async updatePreferences(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!updatePreferences) {
        res.status(501).json({ message: 'Preferences not configured' });
        return;
      }

      const body = req.body;
      const updates: NotificationPreferenceUpdateInput[] = Array.isArray(body?.preferences)
        ? body.preferences
        : Array.isArray(body)
          ? body
          : body?.category
            ? [body]
            : [];

      const saved = await updatePreferences({
        userId: req.user?.id || '',
        userRole: req.user?.role || 'user',
        updates,
      });

      res.status(200).json({
        success: true,
        data: saved,
      });
    } catch (error) {
      next(error);
    }
  },

  async publishPlatformAlert(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!publishPlatformAlert) {
        res.status(501).json({ message: 'Platform alerts not configured' });
        return;
      }

      const { severity, title, message, targetRoles, sendInApp, sendEmail, metadata } =
        req.body || {};
      const result = await publishPlatformAlert({
        severity,
        title,
        message,
        targetRoles,
        sendInApp,
        sendEmail,
        metadata,
      });

      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
});
