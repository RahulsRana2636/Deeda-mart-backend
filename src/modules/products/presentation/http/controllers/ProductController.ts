import { Request, Response, NextFunction } from 'express';
import { CreateProductInput, UpdateProductInput } from '../../../application/ports/ProductRepository.js';
import { PaginationParams } from '../../../../../shared/types/common.types.js';
import { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { ProductImagesUseCases } from '../../../application/use-cases/ProductImagesUseCases.js';

export interface ProductControllerDependencies {
  createProduct: (input: CreateProductInput) => Promise<any>;
  getAllProducts: (options?: { inStockOnly?: boolean }) => Promise<any[]>;
  getProductById: (id: string) => Promise<any>;
  updateProduct: (id: string, input: UpdateProductInput, user?: { id?: string; role?: string }) => Promise<any>;
  deleteProduct: (id: string) => Promise<any>;
  getProductsByOwner: (ownerId: string) => Promise<any[]>;
  getPaginatedProductsForAdmin: (params: PaginationParams) => Promise<any>;
  productImagesUseCases?: ProductImagesUseCases;
}

export interface ProductController {
  createProduct: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getAllProducts: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getProductById: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  updateProduct: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  deleteProduct: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getProductsByOwner: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getAllProductsForAdmin: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  listProductImages?: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  addProductImages?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  reorderProductImages?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  updateProductImage?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  deleteProductImage?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
}

export const createProductController = ({
  createProduct,
  getAllProducts,
  getProductById,
  updateProduct,
  deleteProduct,
  getProductsByOwner,
  getPaginatedProductsForAdmin,
  productImagesUseCases,
}: ProductControllerDependencies): ProductController => ({
  createProduct: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await createProduct({
        ...req.body,
        owner_id: req.user?.id,
      });
      res.status(201).json({ message: 'Products created successfully', data });
    } catch (err) {
      next(err);
    }
  },

  getAllProducts: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const inStockOnly = String(req.query?.inStockOnly || '').toLowerCase() === 'true';
      const data = await getAllProducts(inStockOnly ? { inStockOnly: true } : undefined);
      res.status(200).json({ message: 'Products fetched successfully', data });
    } catch (err) {
      next(err);
    }
  },

  getProductById: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = String(req.params.id);
      const data = await getProductById(id);
      res.status(200).json({ message: 'Product fetched successfully', data });
    } catch (err) {
      next(err);
    }
  },

  updateProduct: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = String(req.params.id);
      const data = await updateProduct(id, req.body, req.user);
      res.status(200).json({ message: 'Product updated successfully', data });
    } catch (err) {
      next(err);
    }
  },

  deleteProduct: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = String(req.params.id);
      const data = await deleteProduct(id);
      res.status(200).json({ message: 'Product deleted successfully', data });
    } catch (err) {
      next(err);
    }
  },

  getProductsByOwner: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      const data = await getProductsByOwner(userId || '');
      res.status(200).json({
        success: true,
        count: data.length,
        products: data,
      });
    } catch (err) {
      next(err);
    }
  },

  getAllProductsForAdmin: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const page = parseInt(req.query.page as string, 10) || 1;
      const limit = parseInt(req.query.limit as string, 10) || 10;
      const result = await getPaginatedProductsForAdmin({ page, limit });

      res.status(200).json({
        success: true,
        message: 'Products fetched successfully',
        data: result.data,
        pagination: result.pagination,
      });
    } catch (err) {
      next(err);
    }
  },

  ...(productImagesUseCases
    ? {
        listProductImages: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
          try {
            const images = await productImagesUseCases.listImages(String(req.params.id));
            res.status(200).json({ success: true, images });
          } catch (err) {
            next(err);
          }
        },
        addProductImages: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const incoming = Array.isArray(req.body?.images) ? req.body.images : [req.body];
            const images = await productImagesUseCases.addImages(
              String(req.params.id),
              incoming,
              req.user,
            );
            res.status(201).json({ success: true, images });
          } catch (err) {
            next(err);
          }
        },
        reorderProductImages: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const images = await productImagesUseCases.reorderImages(
              String(req.params.id),
              req.body?.orderedImageIds || [],
              req.user,
            );
            res.status(200).json({ success: true, images });
          } catch (err) {
            next(err);
          }
        },
        updateProductImage: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const image = await productImagesUseCases.updateImage(
              String(req.params.id),
              String(req.params.imageId),
              {
                is_primary: req.body?.is_primary,
                alt_text: req.body?.alt_text,
              },
              req.user,
            );
            res.status(200).json({ success: true, image });
          } catch (err) {
            next(err);
          }
        },
        deleteProductImage: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const result = await productImagesUseCases.deleteImage(
              String(req.params.id),
              String(req.params.imageId),
              req.user,
            );
            res.status(200).json({ success: true, ...result });
          } catch (err) {
            next(err);
          }
        },
      }
    : {}),
});
