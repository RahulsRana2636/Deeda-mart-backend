import { Router, type RequestHandler } from 'express';
import type { MediaController } from '../controllers/MediaController.js';

export const createMediaRouter = (
  controller: MediaController,
  authenticate: RequestHandler,
  isAdmin: RequestHandler,
): Router => {
  const router = Router();

  router.post('/upload', authenticate, controller.uploadMedia);
  router.post('/signature', authenticate, controller.createSignature);
  router.post('/register', authenticate, controller.registerMedia);
  router.get('/admin/assets', authenticate, isAdmin, controller.listAdminAssets);
  router.patch('/:id', authenticate, controller.updateMetadata);
  router.delete('/:id', authenticate, controller.deleteAsset);

  return router;
};
