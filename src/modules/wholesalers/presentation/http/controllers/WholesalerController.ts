import { Request, Response, NextFunction } from 'express';
import { CreateWholesalerInput } from '../../../application/ports/WholesalerRepository.js';

export interface WholesalerControllerDependencies {
  createWholesaleShop: (input: CreateWholesalerInput) => Promise<any>;
  getAllWholesaleShops: () => Promise<any[]>;
}

export interface WholesalerController {
  createWholesaleShop: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getAllWholesaleShops: (req: Request, res: Response, next: NextFunction) => Promise<void>;
}

export const createWholesalerController = ({
  createWholesaleShop,
  getAllWholesaleShops,
}: WholesalerControllerDependencies): WholesalerController => ({
  createWholesaleShop: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const wholesale = await createWholesaleShop(req.body);
      res.status(201).json({
        message: 'Wholesale shop created successfully',
        wholesale,
      });
    } catch (err) {
      next(err);
    }
  },

  getAllWholesaleShops: async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const wholesalers = await getAllWholesaleShops();
      res.status(200).json({
        count: wholesalers.length,
        wholesalers,
      });
    } catch (err) {
      next(err);
    }
  },
});
