import { ProductRepository } from '../ports/ProductRepository.js';
import { NotFoundError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface GetProductByIdDependencies {
  productRepository: ProductRepository;
  enrichProductsWithOffers?: <T extends { id: string; shop_id?: string; shopId?: string; category?: string | null; price: number; discount_price?: number | null }>(
    products: T[],
  ) => Promise<any[]>;
}

export const createGetProductById =
  ({ productRepository, enrichProductsWithOffers }: GetProductByIdDependencies) =>
  async (id: string): Promise<any> => {
    if (!id) {
      throw new ValidationError('Product ID is required');
    }
    const product = await productRepository.findById(id);
    if (!product) {
      throw new NotFoundError('Product not found');
    }
    if (enrichProductsWithOffers) {
      const enriched = await enrichProductsWithOffers([product]);
      return enriched[0] ?? product;
    }
    return product;
  };
