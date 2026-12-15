import type {
  CatalogRepository,
  CreateBrandInput,
  CreateCategoryInput,
  UpdateBrandInput,
  UpdateCategoryInput,
} from '../ports/CatalogRepository.js';
import {
  slugifyCatalogName,
  validateBrandInput,
  validateCategoryInput,
  type Brand,
  type Category,
} from '../../domain/entities/CatalogEntities.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import { resolveEntityImageAsset } from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface CatalogUseCasesDependencies {
  catalogRepository: CatalogRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
}

export interface CatalogUseCases {
  listCategories(options?: { activeOnly?: boolean; search?: string }): Promise<Category[]>;
  createCategory(input: CreateCategoryInput): Promise<Category>;
  updateCategory(id: string, input: UpdateCategoryInput): Promise<Category>;
  deleteCategory(id: string, reassignCategoryId?: string | null): Promise<void>;

  listBrands(options?: { activeOnly?: boolean; verifiedOnly?: boolean; search?: string }): Promise<Brand[]>;
  createBrand(input: CreateBrandInput): Promise<Brand>;
  updateBrand(id: string, input: UpdateBrandInput): Promise<Brand>;
  deleteBrand(id: string, reassignBrandId?: string | null): Promise<void>;
}

export const createCatalogUseCases = ({
  catalogRepository,
  mediaStorage,
  mediaUseCases,
}: CatalogUseCasesDependencies): CatalogUseCases => ({
  async listCategories(options) {
    return catalogRepository.listCategories(options);
  },

  async createCategory(input) {
    const { normalizedSlug } = validateCategoryInput({
      name: input.name,
      slug: input.slug,
      defaultCommissionRateBps: input.defaultCommissionRateBps,
      defaultGstRate: input.defaultGstRate,
      sortOrder: input.sortOrder,
    });

    const resolvedImg = input.imageUrl
      ? await resolveEntityImageAsset({
          value: input.imageUrl,
          folder: 'categories',
          publicIdPrefix: 'cat',
          mediaStorage,
        })
      : { url: input.imageUrl };

    const created = await catalogRepository.createCategory({
      ...input,
      name: input.name.trim(),
      slug: normalizedSlug || slugifyCatalogName(input.name),
      imageUrl: resolvedImg.url ?? null,
    });

    if (created?.id && resolvedImg.url && mediaUseCases) {
      await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolvedImg.url,
        publicId: resolvedImg.uploaded?.publicId ?? resolvedImg.publicId ?? null,
        provider: resolvedImg.uploaded?.provider,
        folder: 'categories',
        format: resolvedImg.uploaded?.format ?? null,
        width: resolvedImg.uploaded?.width ?? null,
        height: resolvedImg.uploaded?.height ?? null,
        bytes: resolvedImg.uploaded?.bytes ?? null,
        altText: created.name,
        entityType: 'category',
        entityId: created.id,
        slot: 'cover',
      });
    }

    return created;
  },

  async updateCategory(id, input) {
    if (!id) throw new ValidationError('Category ID is required');
    const { normalizedSlug } = validateCategoryInput({
      name: input.name,
      slug: input.slug,
      defaultCommissionRateBps: input.defaultCommissionRateBps,
      defaultGstRate: input.defaultGstRate,
      sortOrder: input.sortOrder,
    });

    if (input.parentId && input.parentId === id) {
      throw new ValidationError('A category cannot be its own parent');
    }

    const resolvedImg =
      input.imageUrl !== undefined && input.imageUrl !== null && input.imageUrl !== ''
        ? await resolveEntityImageAsset({
            value: input.imageUrl,
            folder: 'categories',
            publicIdPrefix: `cat_${id.slice(0, 8)}`,
            mediaStorage,
          })
        : { url: input.imageUrl };

    const updated = await catalogRepository.updateCategory(id, {
      ...input,
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(normalizedSlug !== undefined ? { slug: normalizedSlug } : {}),
      ...(resolvedImg.url !== undefined ? { imageUrl: resolvedImg.url ?? null } : {}),
    });

    if (updated?.id && resolvedImg.url && mediaUseCases) {
      await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolvedImg.url,
        publicId: resolvedImg.uploaded?.publicId ?? resolvedImg.publicId ?? null,
        provider: resolvedImg.uploaded?.provider,
        folder: 'categories',
        format: resolvedImg.uploaded?.format ?? null,
        width: resolvedImg.uploaded?.width ?? null,
        height: resolvedImg.uploaded?.height ?? null,
        bytes: resolvedImg.uploaded?.bytes ?? null,
        altText: updated.name,
        entityType: 'category',
        entityId: updated.id,
        slot: 'cover',
      });
    }

    return updated;
  },

  async deleteCategory(id, reassignCategoryId) {
    if (!id) throw new ValidationError('Category ID is required');
    if (reassignCategoryId && reassignCategoryId === id) {
      throw new ValidationError('Cannot reassign items to the category being deleted');
    }
    return catalogRepository.deleteCategory(id, reassignCategoryId);
  },

  async listBrands(options) {
    return catalogRepository.listBrands(options);
  },

  async createBrand(input) {
    const { normalizedSlug } = validateBrandInput({
      name: input.name,
      slug: input.slug,
      websiteUrl: input.websiteUrl,
    });

    const resolvedLogo = input.logoUrl
      ? await resolveEntityImageAsset({
          value: input.logoUrl,
          folder: 'brands',
          publicIdPrefix: 'brand',
          mediaStorage,
        })
      : { url: input.logoUrl };

    const created = await catalogRepository.createBrand({
      ...input,
      name: input.name.trim(),
      slug: normalizedSlug || slugifyCatalogName(input.name),
      logoUrl: resolvedLogo.url ?? null,
    });

    if (created?.id && resolvedLogo.url && mediaUseCases) {
      await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolvedLogo.url,
        publicId: resolvedLogo.uploaded?.publicId ?? resolvedLogo.publicId ?? null,
        provider: resolvedLogo.uploaded?.provider,
        folder: 'brands',
        format: resolvedLogo.uploaded?.format ?? null,
        width: resolvedLogo.uploaded?.width ?? null,
        height: resolvedLogo.uploaded?.height ?? null,
        bytes: resolvedLogo.uploaded?.bytes ?? null,
        altText: `${created.name} logo`,
        entityType: 'brand',
        entityId: created.id,
        slot: 'logo',
      });
    }

    return created;
  },

  async updateBrand(id, input) {
    if (!id) throw new ValidationError('Brand ID is required');
    const { normalizedSlug } = validateBrandInput({
      name: input.name,
      slug: input.slug,
      websiteUrl: input.websiteUrl,
    });

    const resolvedLogo =
      input.logoUrl !== undefined && input.logoUrl !== null && input.logoUrl !== ''
        ? await resolveEntityImageAsset({
            value: input.logoUrl,
            folder: 'brands',
            publicIdPrefix: `brand_${id.slice(0, 8)}`,
            mediaStorage,
          })
        : { url: input.logoUrl };

    const updated = await catalogRepository.updateBrand(id, {
      ...input,
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(normalizedSlug !== undefined ? { slug: normalizedSlug } : {}),
      ...(resolvedLogo.url !== undefined ? { logoUrl: resolvedLogo.url ?? null } : {}),
    });

    if (updated?.id && resolvedLogo.url && mediaUseCases) {
      await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolvedLogo.url,
        publicId: resolvedLogo.uploaded?.publicId ?? resolvedLogo.publicId ?? null,
        provider: resolvedLogo.uploaded?.provider,
        folder: 'brands',
        format: resolvedLogo.uploaded?.format ?? null,
        width: resolvedLogo.uploaded?.width ?? null,
        height: resolvedLogo.uploaded?.height ?? null,
        bytes: resolvedLogo.uploaded?.bytes ?? null,
        altText: `${updated.name} logo`,
        entityType: 'brand',
        entityId: updated.id,
        slot: 'logo',
      });
    }

    return updated;
  },

  async deleteBrand(id, reassignBrandId) {
    if (!id) throw new ValidationError('Brand ID is required');
    if (reassignBrandId && reassignBrandId === id) {
      throw new ValidationError('Cannot reassign products to the brand being deleted');
    }
    return catalogRepository.deleteBrand(id, reassignBrandId);
  },
});
