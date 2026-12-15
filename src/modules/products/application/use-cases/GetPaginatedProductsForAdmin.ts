import { ProductRepository } from '../ports/ProductRepository.js';
import { PaginatedResult, PaginationParams } from '../../../../shared/types/common.types.js';

export interface GetPaginatedProductsForAdminDependencies {
  productRepository: ProductRepository;
}

export const createGetPaginatedProductsForAdmin =
  ({ productRepository }: GetPaginatedProductsForAdminDependencies) =>
  async (params: PaginationParams): Promise<PaginatedResult<any>> => {
    return productRepository.findPaginatedForAdmin(params);
  };
