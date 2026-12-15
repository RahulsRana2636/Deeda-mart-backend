import { ProductRepository } from '../ports/ProductRepository.js';

export interface GetAllProductsDependencies {
  productRepository: ProductRepository;
  enrichProductsWithOffers?: <T extends { id: string; shop_id?: string; shopId?: string; category?: string | null; price: number; discount_price?: number | null }>(
    products: T[],
  ) => Promise<any[]>;
}

export const createGetAllProducts =
  ({ productRepository, enrichProductsWithOffers }: GetAllProductsDependencies) =>
  async (options?: { inStockOnly?: boolean }): Promise<any[]> => {
    const products = await productRepository.findAll(options);
    if (enrichProductsWithOffers) {
      return enrichProductsWithOffers(products);
    }
    return products;
  };
