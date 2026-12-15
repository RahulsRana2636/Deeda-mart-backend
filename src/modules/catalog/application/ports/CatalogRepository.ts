import type { Brand, Category } from '../../domain/entities/CatalogEntities.js';

export interface CreateCategoryInput {
  name: string;
  slug?: string;
  description?: string | null;
  parentId?: string | null;
  icon?: string | null;
  imageUrl?: string | null;
  defaultCommissionRateBps?: number | null;
  defaultGstRate?: number | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface UpdateCategoryInput {
  name?: string;
  slug?: string;
  description?: string | null;
  parentId?: string | null;
  icon?: string | null;
  imageUrl?: string | null;
  defaultCommissionRateBps?: number | null;
  defaultGstRate?: number | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface CreateBrandInput {
  name: string;
  slug?: string;
  description?: string | null;
  logoUrl?: string | null;
  websiteUrl?: string | null;
  isVerified?: boolean;
  isActive?: boolean;
}

export interface UpdateBrandInput {
  name?: string;
  slug?: string;
  description?: string | null;
  logoUrl?: string | null;
  websiteUrl?: string | null;
  isVerified?: boolean;
  isActive?: boolean;
}

export interface CatalogRepository {
  listCategories(options?: { activeOnly?: boolean; search?: string }): Promise<Category[]>;
  findCategoryById(id: string): Promise<Category | null>;
  createCategory(input: CreateCategoryInput & { slug: string }): Promise<Category>;
  updateCategory(id: string, input: UpdateCategoryInput): Promise<Category>;
  deleteCategory(id: string, reassignCategoryId?: string | null): Promise<void>;

  listBrands(options?: { activeOnly?: boolean; verifiedOnly?: boolean; search?: string }): Promise<Brand[]>;
  findBrandById(id: string): Promise<Brand | null>;
  createBrand(input: CreateBrandInput & { slug: string }): Promise<Brand>;
  updateBrand(id: string, input: UpdateBrandInput): Promise<Brand>;
  deleteBrand(id: string, reassignBrandId?: string | null): Promise<void>;
}
