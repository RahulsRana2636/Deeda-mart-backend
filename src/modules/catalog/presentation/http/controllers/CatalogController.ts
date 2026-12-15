import type { Request, Response, NextFunction } from 'express';
import type { CatalogUseCases } from '../../../application/use-cases/CatalogUseCases.js';

export interface CatalogController {
  listPublicCategories(req: Request, res: Response, next: NextFunction): Promise<void>;
  listPublicBrands(req: Request, res: Response, next: NextFunction): Promise<void>;
  listAdminCategories(req: Request, res: Response, next: NextFunction): Promise<void>;
  createCategory(req: Request, res: Response, next: NextFunction): Promise<void>;
  updateCategory(req: Request, res: Response, next: NextFunction): Promise<void>;
  deleteCategory(req: Request, res: Response, next: NextFunction): Promise<void>;
  listAdminBrands(req: Request, res: Response, next: NextFunction): Promise<void>;
  createBrand(req: Request, res: Response, next: NextFunction): Promise<void>;
  updateBrand(req: Request, res: Response, next: NextFunction): Promise<void>;
  deleteBrand(req: Request, res: Response, next: NextFunction): Promise<void>;
}

export const createCatalogController = (catalog: CatalogUseCases): CatalogController => ({
  async listPublicCategories(req, res, next) {
    try {
      const categories = await catalog.listCategories({
        activeOnly: true,
        search: req.query.search ? String(req.query.search) : undefined,
      });
      res.status(200).json({ success: true, data: categories });
    } catch (err) {
      next(err);
    }
  },

  async listPublicBrands(req, res, next) {
    try {
      const brands = await catalog.listBrands({
        activeOnly: true,
        verifiedOnly: req.query.verifiedOnly === 'true',
        search: req.query.search ? String(req.query.search) : undefined,
      });
      res.status(200).json({ success: true, data: brands });
    } catch (err) {
      next(err);
    }
  },

  async listAdminCategories(req, res, next) {
    try {
      const categories = await catalog.listCategories({
        activeOnly: req.query.activeOnly === 'true',
        search: req.query.search ? String(req.query.search) : undefined,
      });
      res.status(200).json({ success: true, data: categories });
    } catch (err) {
      next(err);
    }
  },

  async createCategory(req, res, next) {
    try {
      const created = await catalog.createCategory(req.body || {});
      res.status(201).json({ success: true, message: 'Category created successfully', data: created });
    } catch (err) {
      next(err);
    }
  },

  async updateCategory(req, res, next) {
    try {
      const updated = await catalog.updateCategory(String(req.params.id), req.body || {});
      res.status(200).json({ success: true, message: 'Category updated successfully', data: updated });
    } catch (err) {
      next(err);
    }
  },

  async deleteCategory(req, res, next) {
    try {
      const reassignCategoryId =
        req.query.reassignCategoryId ? String(req.query.reassignCategoryId) : req.body?.reassignCategoryId ?? null;
      await catalog.deleteCategory(String(req.params.id), reassignCategoryId);
      res.status(200).json({ success: true, message: 'Category deleted successfully' });
    } catch (err) {
      next(err);
    }
  },

  async listAdminBrands(req, res, next) {
    try {
      const brands = await catalog.listBrands({
        activeOnly: req.query.activeOnly === 'true',
        verifiedOnly: req.query.verifiedOnly === 'true',
        search: req.query.search ? String(req.query.search) : undefined,
      });
      res.status(200).json({ success: true, data: brands });
    } catch (err) {
      next(err);
    }
  },

  async createBrand(req, res, next) {
    try {
      const created = await catalog.createBrand(req.body || {});
      res.status(201).json({ success: true, message: 'Brand created successfully', data: created });
    } catch (err) {
      next(err);
    }
  },

  async updateBrand(req, res, next) {
    try {
      const updated = await catalog.updateBrand(String(req.params.id), req.body || {});
      res.status(200).json({ success: true, message: 'Brand updated successfully', data: updated });
    } catch (err) {
      next(err);
    }
  },

  async deleteBrand(req, res, next) {
    try {
      const reassignBrandId =
        req.query.reassignBrandId ? String(req.query.reassignBrandId) : req.body?.reassignBrandId ?? null;
      await catalog.deleteBrand(String(req.params.id), reassignBrandId);
      res.status(200).json({ success: true, message: 'Brand deleted successfully' });
    } catch (err) {
      next(err);
    }
  },
});
