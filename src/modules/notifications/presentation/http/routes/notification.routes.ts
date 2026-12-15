import { Router, type RequestHandler } from 'express';
import type { NotificationController } from '../controllers/NotificationController.js';
import { verifyToken, isAdmin } from '../../../../auth/presentation/http/middleware/authMiddleware.js';

export const createNotificationRouter = (
  controller: NotificationController,
  authenticate: RequestHandler = verifyToken as unknown as RequestHandler,
  requireAdmin: RequestHandler = isAdmin as unknown as RequestHandler,
): Router => {
  const router = Router();

  router.get('/logs', authenticate, requireAdmin, controller.getLogs);
  router.post('/logs/:id/retry', authenticate, requireAdmin, controller.retryLog);
  router.post('/platform-alert', authenticate, requireAdmin, controller.publishPlatformAlert);

  return router;
};

export const createUserNotificationRouter = (
  controller: NotificationController,
  authenticate: RequestHandler = verifyToken as unknown as RequestHandler,
): Router => {
  const router = Router();

  router.use(authenticate);

  router.get('/', controller.getNotifications);
  router.get('/unread-count', controller.getUnreadCount);
  router.patch('/read-all', controller.markAllAsRead);
  router.patch('/:id/read', controller.markAsRead);
  router.get('/preferences', controller.getPreferences);
  router.patch('/preferences', controller.updatePreferences);

  return router;
};
