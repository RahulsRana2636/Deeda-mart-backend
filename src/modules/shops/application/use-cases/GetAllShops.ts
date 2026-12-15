import { ShopRepository } from '../ports/ShopRepository.js';

export interface GetAllShopsDependencies {
  shopRepository: ShopRepository;
}

export const createGetAllShops =
  ({ shopRepository }: GetAllShopsDependencies) =>
  async (): Promise<any[]> => {
    return shopRepository.findAll();
  };
