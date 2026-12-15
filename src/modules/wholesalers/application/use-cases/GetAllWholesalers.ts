import { WholesalerRepository } from '../ports/WholesalerRepository.js';

export interface GetAllWholesalersDependencies {
  wholesalerRepository: WholesalerRepository;
}

export const createGetAllWholesalers =
  ({ wholesalerRepository }: GetAllWholesalersDependencies) =>
  async (): Promise<any[]> => {
    return wholesalerRepository.findAll();
  };
