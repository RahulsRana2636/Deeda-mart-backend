import { ProductRepository } from '../ports/ProductRepository.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface DeleteProductDependencies {
  productRepository: ProductRepository;
}

export const createDeleteProduct =
  ({ productRepository }: DeleteProductDependencies) =>
  async (id: string): Promise<any> => {
    if (!id) {
      throw new ValidationError('Product ID is required');
    }
    return productRepository.softDelete(id);
  };
