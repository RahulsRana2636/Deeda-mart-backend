import { WholesalerRepository, CreateWholesalerInput } from '../ports/WholesalerRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { resolveEntityImageUrl } from '../../../../infrastructure/media/resolveMediaUrl.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface CreateWholesalerDependencies {
  wholesalerRepository: WholesalerRepository;
  mediaStorage?: MediaStoragePort;
}

export const createCreateWholesaler =
  ({ wholesalerRepository, mediaStorage }: CreateWholesalerDependencies) =>
  async (input: CreateWholesalerInput): Promise<any> => {
    if (!input.business_name || input.business_name.trim() === '') {
      throw new ValidationError('Name and owner_id are required');
    }
    if (!input.owner_id) {
      throw new ValidationError('Name and owner_id are required');
    }

    const resolvedBannerUrl = await resolveEntityImageUrl({
      value: input.banner_url,
      folder: 'wholesalers',
      publicIdPrefix: 'wholesaler',
      mediaStorage,
    });

    return wholesalerRepository.create({
      ...input,
      ...(resolvedBannerUrl !== undefined ? { banner_url: resolvedBannerUrl || undefined } : {}),
    });
  };
