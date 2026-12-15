import { ProductRepository } from '../ports/ProductRepository.js';
import { UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetProductsByOwnerDependencies {
  productRepository: ProductRepository;
}

export const createGetProductsByOwner =
  ({ productRepository }: GetProductsByOwnerDependencies) =>
  async (ownerId: string): Promise<any[]> => {
    if (!ownerId) {
      throw new UnauthorizedError('User not authenticated');
    }
    return productRepository.findByOwnerId(ownerId);
  };
