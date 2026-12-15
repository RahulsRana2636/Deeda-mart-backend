import { Router } from 'express';
import { ShopController } from '../controllers/ShopController.js';
import { verifyToken, allowRoles } from '../../../../auth/presentation/http/middleware/authMiddleware.js';

export const createShopRouter = (shopController: ShopController): Router => {
  const router = Router();

  // Get shops owned by the logged-in user (merchant / admin)
  router.get('/shops', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.getShopsByOwner);

  // Get all shops (admin/public where needed)
  router.get('/all-shops', shopController.getAllShops);

  // Get single shop by ID
  router.get('/get-shop/:id', shopController.getShopById);

  // Get products owned by the logged-in user (merchant / admin)
  router.get('/products', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.getProductsByOwner);

  // Create new storefront
  router.post('/create-shop', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.createShop);

  // Update storefront
  router.put('/update-shop/:id', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.updateShop);

  // Delete storefront
  router.delete('/delete-shop/:id', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.deleteShop);

  // Submit KYC verification documents
  if (shopController.submitKyc) {
    router.post('/:id/kyc', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.submitKyc);
  }

  // Shop Gallery endpoints
  if (shopController.listGallery) {
    router.get('/:id/gallery', shopController.listGallery);
  }
  if (shopController.addGalleryImages) {
    router.post('/:id/gallery', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.addGalleryImages);
  }
  if (shopController.reorderGallery) {
    router.patch('/:id/gallery/reorder', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.reorderGallery);
  }
  if (shopController.updateGalleryImage) {
    router.patch('/:id/gallery/:imageId', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.updateGalleryImage);
  }
  if (shopController.deleteGalleryImage) {
    router.delete('/:id/gallery/:imageId', verifyToken, allowRoles('shopkeeper', 'admin'), shopController.deleteGalleryImage);
  }

  return router;
};
