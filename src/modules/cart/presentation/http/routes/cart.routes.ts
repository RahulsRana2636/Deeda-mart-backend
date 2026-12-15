import { Router, RequestHandler } from 'express';
import type { CartRepository } from '../../../application/ports/CartRepository.js';
import type { CartProductStockPort } from '../../../application/use-cases/AddToCart.js';
import { createAddItemHandler, createGetCartHandler, createRemoveCartItemHandler, createUpdateCartItemHandler, createClearCartHandler, createGetCartSummaryHandler } from '../controllers/CartController.js';

export const createCartRouter = (
  repository: CartRepository,
  authenticate: RequestHandler,
  productStockPort?: CartProductStockPort,
) => {
  const router = Router();

  router.use(authenticate);

  // GET endpoints
  router.get('/', createGetCartHandler(repository));
  router.get('/items', createGetCartHandler(repository));

  // POST endpoint
  router.post('/items', createAddItemHandler(repository, productStockPort));

    router.patch(
    '/items/:productId',
    createUpdateCartItemHandler(repository, productStockPort),
  );

  router.delete(
    '/items/:productId',
    createRemoveCartItemHandler(repository),
  );

  router.delete('/items', createClearCartHandler(repository));

  router.get('/summary', createGetCartSummaryHandler(repository));

  return router;
};