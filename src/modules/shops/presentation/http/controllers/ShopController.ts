import { Request, Response, NextFunction } from 'express';
import { CreateShopInput, UpdateShopInput } from '../../../application/ports/ShopRepository.js';
import { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { ShopGalleryUseCases } from '../../../application/use-cases/ShopGalleryUseCases.js';

export interface ShopControllerDependencies {
  createShop: (input: CreateShopInput) => Promise<any>;
  getAllShops: () => Promise<any[]>;
  getShopById: (id: string) => Promise<any>;
  getShopsByOwner: (ownerId: string) => Promise<any[]>;
  updateShop: (id: string, input: UpdateShopInput) => Promise<any>;
  deleteShop: (id: string) => Promise<void>;
  getProductsByOwner: (ownerId: string) => Promise<any[]>;
  shopGalleryUseCases?: ShopGalleryUseCases;
  submitShopKyc?: (params: {
    shopId: string;
    ownerId: string;
    isAdmin?: boolean;
    kycDocuments: Array<{ type: string; label: string; url: string; uploadedAt?: string }>;
    notes?: string | null;
  }) => Promise<any>;
}

export interface ShopController {
  createShop: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getAllShops: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getShopById: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  getShopsByOwner: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  updateShop: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  deleteShop: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  getProductsByOwner: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  submitKyc?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  listGallery?: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  addGalleryImages?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  reorderGallery?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  updateGalleryImage?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
  deleteGalleryImage?: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>;
}

export const createShopController = ({
  createShop,
  getAllShops,
  getShopById,
  getShopsByOwner,
  updateShop,
  deleteShop,
  getProductsByOwner,
  shopGalleryUseCases,
  submitShopKyc,
}: ShopControllerDependencies): ShopController => ({
  createShop: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const owner_id = req.user?.id;
      const {
        name,
        legal_name,
        gstin,
        gst_registration_type,
        pan,
        state,
        state_code,
        registered_address,
        pincode,
        signature_url,
        location,
        category,
        logo_url,
        logo_alt_text,
        banner_url,
        banner_alt_text,
        gallery_images,
        is_active,
        owner_id: explicitOwnerId,
      } = req.body;

      const shop = await createShop({
        name,
        ...(legal_name !== undefined && { legal_name }),
        ...(gstin !== undefined && { gstin }),
        ...(gst_registration_type !== undefined && { gst_registration_type }),
        ...(pan !== undefined && { pan }),
        ...(state !== undefined && { state }),
        ...(state_code !== undefined && { state_code }),
        ...(registered_address !== undefined && { registered_address }),
        ...(pincode !== undefined && { pincode }),
        ...(signature_url !== undefined && { signature_url }),
        location,
        category,
        ...(logo_url !== undefined && { logo_url }),
        ...(logo_alt_text !== undefined && { logo_alt_text }),
        banner_url,
        ...(banner_alt_text !== undefined && { banner_alt_text }),
        ...(gallery_images !== undefined && { gallery_images }),
        is_active: is_active !== undefined ? Boolean(is_active) : true,
        owner_id: explicitOwnerId || owner_id || '',
      });

      res.status(201).json({
        message: 'Shop created successfully',
        shop,
      });
    } catch (err) {
      next(err);
    }
  },

  getAllShops: async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const shops = await getAllShops();
      res.status(200).json({
        count: shops.length,
        shops,
      });
    } catch (err) {
      next(err);
    }
  },

  getShopById: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const shop = await getShopById(id as string);
      if (!shop) {
        res.status(404).json({ message: 'Shop not found' });
        return;
      }
      res.status(200).json({
        success: true,
        shop,
      });
    } catch (err) {
      next(err);
    }
  },

  getShopsByOwner: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      const shops = await getShopsByOwner(userId || '');
      res.status(200).json({
        success: true,
        count: shops.length,
        shops,
      });
    } catch (err) {
      next(err);
    }
  },

  updateShop: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const {
        name,
        legal_name,
        gstin,
        gst_registration_type,
        pan,
        state,
        state_code,
        registered_address,
        pincode,
        signature_url,
        location,
        category,
        logo_url,
        logo_alt_text,
        banner_url,
        banner_alt_text,
        gallery_images,
        is_active,
        owner_id,
      } = req.body;

      const updated = await updateShop(id as string, {
        ...(name !== undefined && { name }),
        ...(legal_name !== undefined && { legal_name }),
        ...(gstin !== undefined && { gstin }),
        ...(gst_registration_type !== undefined && { gst_registration_type }),
        ...(pan !== undefined && { pan }),
        ...(state !== undefined && { state }),
        ...(state_code !== undefined && { state_code }),
        ...(registered_address !== undefined && { registered_address }),
        ...(pincode !== undefined && { pincode }),
        ...(signature_url !== undefined && { signature_url }),
        ...(location !== undefined && { location }),
        ...(category !== undefined && { category }),
        ...(logo_url !== undefined && { logo_url }),
        ...(logo_alt_text !== undefined && { logo_alt_text }),
        ...(banner_url !== undefined && { banner_url }),
        ...(banner_alt_text !== undefined && { banner_alt_text }),
        ...(gallery_images !== undefined && { gallery_images }),
        ...(is_active !== undefined && { is_active: Boolean(is_active) }),
        ...(owner_id !== undefined && { owner_id }),
      });

      res.status(200).json({
        message: 'Shop updated successfully',
        shop: updated,
      });
    } catch (err) {
      next(err);
    }
  },

  deleteShop: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      await deleteShop(id as string);
      res.status(200).json({
        message: 'Shop deleted successfully',
      });
    } catch (err) {
      next(err);
    }
  },

  getProductsByOwner: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user?.id;
      const products = await getProductsByOwner(userId || '');
      res.status(200).json({
        success: true,
        count: products.length,
        products,
      });
    } catch (err) {
      next(err);
    }
  },

  submitKyc: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!submitShopKyc) {
        res.status(501).json({ message: 'KYC submission not configured' });
        return;
      }
      const { id } = req.params;
      const { kyc_documents, notes } = req.body || {};
      const updated = await submitShopKyc({
        shopId: String(id),
        ownerId: req.user?.id || '',
        isAdmin: req.user?.role === 'admin',
        kycDocuments: Array.isArray(kyc_documents) ? kyc_documents : [],
        notes: notes ?? null,
      });
      res.status(200).json({
        success: true,
        message: 'KYC documents submitted for verification',
        shop: updated,
      });
    } catch (err) {
      next(err);
    }
  },

  ...(shopGalleryUseCases
    ? {
        listGallery: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
          try {
            const gallery = await shopGalleryUseCases.listGallery(String(req.params.id));
            res.status(200).json({ success: true, gallery });
          } catch (err) {
            next(err);
          }
        },
        addGalleryImages: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const incoming = Array.isArray(req.body?.images) ? req.body.images : [req.body];
            const gallery = await shopGalleryUseCases.addImages(
              String(req.params.id),
              incoming,
              req.user,
            );
            res.status(201).json({ success: true, gallery });
          } catch (err) {
            next(err);
          }
        },
        reorderGallery: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const gallery = await shopGalleryUseCases.reorderGallery(
              String(req.params.id),
              req.body?.orderedImageIds || [],
              req.user,
            );
            res.status(200).json({ success: true, gallery });
          } catch (err) {
            next(err);
          }
        },
        updateGalleryImage: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const image = await shopGalleryUseCases.updateImage(
              String(req.params.id),
              String(req.params.imageId),
              {
                alt_text: req.body?.alt_text,
                caption: req.body?.caption,
              },
              req.user,
            );
            res.status(200).json({ success: true, image });
          } catch (err) {
            next(err);
          }
        },
        deleteGalleryImage: async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
          try {
            const result = await shopGalleryUseCases.deleteImage(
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
