import { ShopRepository } from '../ports/ShopRepository.js';
import { UnauthorizedError } from '../../../../shared/errors/DomainErrors.js';

export interface GetShopsByOwnerDependencies {
  shopRepository: ShopRepository;
}

export const createGetShopsByOwner =
  ({ shopRepository }: GetShopsByOwnerDependencies) =>
  async (ownerId: string): Promise<any[]> => {
    if (!ownerId) {
      throw new UnauthorizedError('User not authenticated');
    }
    return shopRepository.findByOwnerId(ownerId);
  };
