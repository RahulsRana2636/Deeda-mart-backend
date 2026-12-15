import { ProductRepository } from '../ports/ProductRepository.js';

export interface CountProductsDependencies {
  productRepository: ProductRepository;
}

export const createCountProducts =
  ({ productRepository }: CountProductsDependencies) =>
  async (): Promise<number> => {
    return productRepository.countActive();
  };
