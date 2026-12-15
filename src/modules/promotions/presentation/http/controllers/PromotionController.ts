import type { Response, NextFunction, Request } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import { NotFoundError, UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';
import type { PromotionCreatorRole } from '../../../domain/entities/Promotion.js';
import type {
  createCreatePromotion,
  createDeletePromotion,
  createGetPromotionById,
  createListPromotions,
  createTogglePromotionStatus,
  createUpdatePromotion,
} from '../../../application/use-cases/PromotionManagementUseCases.js';
import type {
  createGetActiveCampaigns,
  createGetActiveDealsOverview,
  createGetProductOffers,
  createGetShopActivePromotions,
} from '../../../application/use-cases/PromotionDiscoveryUseCases.js';

export interface PromotionProductLookupPort {
  getProductSummaryById(productId: string): Promise<{
    id: string;
    shopId: string;
    category?: string | null;
    price: number;
    discountPrice?: number | null;
  } | null>;
}

export interface PromotionControllerDependencies {
  createPromotion: ReturnType<typeof createCreatePromotion>;
  updatePromotion: ReturnType<typeof createUpdatePromotion>;
  togglePromotionStatus: ReturnType<typeof createTogglePromotionStatus>;
  deletePromotion: ReturnType<typeof createDeletePromotion>;
  listPromotions: ReturnType<typeof createListPromotions>;
  getPromotionById: ReturnType<typeof createGetPromotionById>;
  getActiveDealsOverview: ReturnType<typeof createGetActiveDealsOverview>;
  getActiveCampaigns: ReturnType<typeof createGetActiveCampaigns>;
  getProductOffers: ReturnType<typeof createGetProductOffers>;
  getShopActivePromotions: ReturnType<typeof createGetShopActivePromotions>;
  productLookup: PromotionProductLookupPort;
}

export const createPromotionController = (deps: PromotionControllerDependencies) => ({
  getActiveDeals: async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const overview = await deps.getActiveDealsOverview();
      res.status(200).json({ success: true, data: overview });
    } catch (error) {
      next(error);
    }
  },

  getActiveCampaigns: async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaigns = await deps.getActiveCampaigns();
      res.status(200).json({ success: true, data: campaigns });
    } catch (error) {
      next(error);
    }
  },

  getProductOffers: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const productId = String(req.params.productId || '');
      const product = await deps.productLookup.getProductSummaryById(productId);
      if (!product) {
        throw new NotFoundError('Product not found');
      }
      const data = await deps.getProductOffers(product);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  getShopActivePromotions: async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const shopId = String(req.params.shopId || '');
      const data = await deps.getShopActivePromotions(shopId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  listPromotions: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as PromotionCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const { promoType, scope, shopId, status, search, page, limit } = req.query;
      const result = await deps.listPromotions({
        actorId: userId,
        actorRole: role,
        promoType: promoType ? (String(promoType) as any) : 'all',
        scope: scope ? (String(scope) as any) : 'all',
        shopId: shopId ? String(shopId) : undefined,
        status: status ? (String(status) as any) : 'all',
        search: search ? String(search) : undefined,
        page: page ? Number(page) : 1,
        limit: limit ? Number(limit) : 20,
      });

      res.status(200).json({
        success: true,
        data: result.promotions,
        summary: result.summary,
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

  getPromotionById: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as PromotionCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const promo = await deps.getPromotionById({
        actorId: userId,
        actorRole: role,
        promotionId: String(req.params.promotionId),
      });

      res.status(200).json({ success: true, data: promo });
    } catch (error) {
      next(error);
    }
  },

  createPromotion: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as PromotionCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const created = await deps.createPromotion({
        ...req.body,
        actorId: userId,
        actorRole: role,
      });

      res.status(201).json({
        success: true,
        message: `Promotion "${created.title}" created successfully`,
        data: created,
      });
    } catch (error) {
      next(error);
    }
  },

  updatePromotion: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as PromotionCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const updated = await deps.updatePromotion({
        ...req.body,
        actorId: userId,
        actorRole: role,
        promotionId: String(req.params.promotionId),
      });

      res.status(200).json({
        success: true,
        message: `Promotion "${updated.title}" updated successfully`,
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  },

  togglePromotionStatus: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as PromotionCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const updated = await deps.togglePromotionStatus({
        actorId: userId,
        actorRole: role,
        promotionId: String(req.params.promotionId),
        isActive: Boolean(req.body?.isActive),
      });

      res.status(200).json({
        success: true,
        message: `Promotion "${updated.title}" is now ${updated.isActive ? 'active' : 'inactive'}`,
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  },

  deletePromotion: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role as PromotionCreatorRole;
      if (!userId) throw new UnauthorizedError('Authentication required');

      await deps.deletePromotion({
        actorId: userId,
        actorRole: role,
        promotionId: String(req.params.promotionId),
      });

      res.status(200).json({
        success: true,
        message: 'Promotion deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  },
});

export type PromotionController = ReturnType<typeof createPromotionController>;
