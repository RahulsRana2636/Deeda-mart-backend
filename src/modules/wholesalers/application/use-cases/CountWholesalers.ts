import { WholesalerRepository } from '../ports/WholesalerRepository.js';

export interface CountWholesalersDependencies {
  wholesalerRepository: WholesalerRepository;
}

export const createCountWholesalers =
  ({ wholesalerRepository }: CountWholesalersDependencies) =>
  async (): Promise<number> => {
    return wholesalerRepository.count();
  };
