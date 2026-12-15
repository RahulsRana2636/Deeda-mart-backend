import { ShopRepository } from '../ports/ShopRepository.js';

export interface CountShopsDependencies {
  shopRepository: ShopRepository;
}

export const createCountShops =
  ({ shopRepository }: CountShopsDependencies) =>
  async (): Promise<number> => {
    return shopRepository.count();
  };
