import { Router } from 'express';
import { ProductController } from '../controllers/ProductController.js';
import { verifyToken, allowRoles } from '../../../../auth/presentation/http/middleware/authMiddleware.js';

export const createProductRouter = (productController: ProductController): Router => {
  const router = Router();

  router.post('/create-product', verifyToken, allowRoles('admin', 'shopkeeper'), productController.createProduct);
  router.get('/get-all-products', productController.getAllProducts);
  router.get('/get-product/:id', productController.getProductById);
  router.put('/update-product/:id', verifyToken, allowRoles('admin', 'shopkeeper'), productController.updateProduct);
  router.delete('/delete-product/:id', verifyToken, allowRoles('admin', 'shopkeeper'), productController.deleteProduct);

  if (productController.listProductImages) {
    router.get('/:id/images', productController.listProductImages);
  }
  if (productController.addProductImages) {
    router.post('/:id/images', verifyToken, allowRoles('admin', 'shopkeeper'), productController.addProductImages);
  }
  if (productController.reorderProductImages) {
    router.patch('/:id/images/reorder', verifyToken, allowRoles('admin', 'shopkeeper'), productController.reorderProductImages);
  }
  if (productController.updateProductImage) {
    router.patch('/:id/images/:imageId', verifyToken, allowRoles('admin', 'shopkeeper'), productController.updateProductImage);
  }
  if (productController.deleteProductImage) {
    router.delete('/:id/images/:imageId', verifyToken, allowRoles('admin', 'shopkeeper'), productController.deleteProductImage);
  }

  return router;
};
