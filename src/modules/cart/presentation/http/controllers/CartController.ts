import type { Request, Response, NextFunction } from 'express';
import type { CartRepository } from '../../../application/ports/CartRepository.js';
import { createAddToCart, type CartProductStockPort } from '../../../application/use-cases/AddToCart.js';
import { createGetCart } from '../../../application/use-cases/GetCart.js';
import { createUpdateCartItemQuantity } from '../../../application/use-cases/UpdateCartItem.js';
import { createRemoveCartItem } from '../../../application/use-cases/RemoveFromCart.js';
import { createClearCart } from '../../../application/use-cases/ClearCart.js';
import { createGetCartSummary } from '../../../application/use-cases/GetCartSummary.js';

type AuthRequest = Request & {
  user?: { id?: string; userId?: string };
};

export const createGetCartHandler = (repository: CartRepository) => {
  const getCart = createGetCart(repository);

  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const user = (req as AuthRequest).user;
      const userId = user?.id ?? user?.userId;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
        return;
      }

      const cart = await getCart(userId);

      res.status(200).json({
        success: true,
        message: 'Cart fetched successfully',
        data: cart,
      });
    } catch (error) {
      next(error);
    }
  };
};

export const createAddItemHandler = (
  repository: CartRepository,
  productStockPort?: CartProductStockPort,
) => {
  const addToCart = createAddToCart(repository, productStockPort);

  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const user = (req as AuthRequest).user;
      const userId = user?.id ?? user?.userId;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
        return;
      }

      const { productId, quantity = 1 } = req.body;

      if (typeof productId !== 'string' || !productId.trim()) {
        res.status(400).json({
          success: false,
          message: 'Valid productId is required',
        });
        return;
      }

      const item = await addToCart(userId, productId, quantity);

      res.status(201).json({
        success: true,
        message: 'Product added to cart',
        data: item,
      });
    } catch (error) {
      next(error);
    }
  };
};


export const createUpdateCartItemHandler = (
  repository: CartRepository,
  productStockPort?: CartProductStockPort,
) => {
  const updateQuantity = createUpdateCartItemQuantity(repository, productStockPort);

  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const user = (req as AuthRequest).user;
      const userId = user?.id ?? user?.userId;
      const rawProductId = req.params.productId;
      const productId = (Array.isArray(rawProductId) ? rawProductId[0] : rawProductId) as string;
      const { quantity } = req.body;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
        return;
      }

      if (!productId || typeof productId !== 'string' || !productId.trim()) {
        res.status(400).json({
          success: false,
          message: 'Valid productId is required',
        });
        return;
      }

      if (!Number.isInteger(quantity) || quantity < 1) {
        res.status(400).json({
          success: false,
          message: 'Quantity must be a positive integer',
        });
        return;
      }

      const item = await updateQuantity(
        userId,
        productId,
        quantity,
      );

      res.status(200).json({
        success: true,
        message: 'Cart item quantity updated',
        data: item,
      });
    } catch (error) {
      next(error);
    }
  };
};

export const createRemoveCartItemHandler = (
  repository: CartRepository,
) => {
  const removeItem = createRemoveCartItem(repository);

  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const user = (req as AuthRequest).user;
      const userId = user?.id ?? user?.userId;
      const rawProductId = req.params.productId;
      const productId = (Array.isArray(rawProductId) ? rawProductId[0] : rawProductId) as string;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
        return;
      }

      if (!productId || typeof productId !== 'string' || !productId.trim()) {
        res.status(400).json({
          success: false,
          message: 'Valid productId is required',
        });
        return;
      }

      const result = await removeItem(userId, productId);

      res.status(200).json({
        success: true,
        message: 'Cart item removed',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
};


export const createClearCartHandler = (
  repository: CartRepository,
) => {
  const clearCart = createClearCart(repository);

  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const user = (req as AuthRequest).user;
      const userId = user?.id ?? user?.userId;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
        return;
      }

      await clearCart(userId);

      res.status(200).json({
        success: true,
        message: 'Cart cleared successfully',
      });
    } catch (error) {
      next(error);
    }
  };
};


export const createGetCartSummaryHandler = (
  repository: CartRepository,
) => {
  const getCartSummary = createGetCartSummary(repository);

  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const user = (req as AuthRequest).user;
      const userId = user?.id ?? user?.userId;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
        return;
      }

      const summary = await getCartSummary(userId);

      res.status(200).json({
        success: true,
        message: 'Cart summary fetched successfully',
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  };
};


