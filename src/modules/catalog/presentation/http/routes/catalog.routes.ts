import { Router, type RequestHandler } from 'express';
import type { CatalogController } from '../controllers/CatalogController.js';

export const createPublicCatalogRouter = (controller: CatalogController): Router => {
  const router = Router();
  router.get('/categories', controller.listPublicCategories);
  router.get('/brands', controller.listPublicBrands);
  return router;
};

export const createAdminCatalogRouter = (
  controller: CatalogController,
  authenticate: RequestHandler,
  isAdmin: RequestHandler,
): Router => {
  const router = Router();
  router.use(authenticate, isAdmin);

  router.get('/categories', controller.listAdminCategories);
  router.post('/categories', controller.createCategory);
  router.put('/categories/:id', controller.updateCategory);
  router.patch('/categories/:id', controller.updateCategory);
  router.delete('/categories/:id', controller.deleteCategory);

  router.get('/brands', controller.listAdminBrands);
  router.post('/brands', controller.createBrand);
  router.put('/brands/:id', controller.updateBrand);
  router.patch('/brands/:id', controller.updateBrand);
  router.delete('/brands/:id', controller.deleteBrand);

  return router;
};
