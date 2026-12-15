import { Router } from 'express';
import { WholesalerController } from '../controllers/WholesalerController.js';
import { verifyToken, allowRoles } from '../../../../auth/presentation/http/middleware/authMiddleware.js';

export const createWholesaleRouter = (wholesalerController: WholesalerController): Router => {
  const router = Router();

  router.post(
    '/create-wholesale',
    verifyToken,
    allowRoles('admin', 'wholesaler'),
    wholesalerController.createWholesaleShop
  );

  router.get(
    '/get-all-wholesalers',
    verifyToken,
    allowRoles('admin', 'wholesaler'),
    wholesalerController.getAllWholesaleShops
  );

  return router;
};
