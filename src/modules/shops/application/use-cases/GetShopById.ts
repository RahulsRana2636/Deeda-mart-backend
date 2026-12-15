import { ShopRepository } from '../ports/ShopRepository.js';

export interface GetShopByIdDependencies {
  shopRepository: ShopRepository;
}

export const createGetShopById =
  ({ shopRepository }: GetShopByIdDependencies) =>
  async (id: string): Promise<any> => {
    return shopRepository.findById(id);
  };
