import { ValidationError } from '../../../../shared/errors/DomainErrors.js';
import { isValidGstRate } from '../../../documents/domain/services/IndianGstRegistry.js';

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  parentName?: string | null;
  icon: string | null;
  imageUrl: string | null;
  defaultCommissionRateBps: number | null;
  defaultGstRate: number | null;
  sortOrder: number;
  isActive: boolean;
  productsCount?: number;
  shopsCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Brand {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  websiteUrl: string | null;
  isVerified: boolean;
  isActive: boolean;
  productsCount?: number;
  createdAt: string;
  updatedAt: string;
}

export const slugifyCatalogName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

export const validateCategoryInput = (input: {
  name?: string;
  slug?: string;
  defaultCommissionRateBps?: number | null;
  defaultGstRate?: number | null;
  sortOrder?: number;
}): { normalizedSlug?: string } => {
  if (input.name !== undefined && (!input.name || input.name.trim().length < 2)) {
    throw new ValidationError('Category name must be at least 2 characters long');
  }

  let normalizedSlug: string | undefined;
  if (input.slug !== undefined || input.name !== undefined) {
    const rawSlug = input.slug?.trim() || (input.name ? slugifyCatalogName(input.name) : '');
    normalizedSlug = slugifyCatalogName(rawSlug);
    if (!normalizedSlug) {
      throw new ValidationError('Category slug cannot be empty');
    }
  }

  if (
    input.defaultCommissionRateBps !== undefined &&
    input.defaultCommissionRateBps !== null
  ) {
    const bps = Number(input.defaultCommissionRateBps);
    if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
      throw new ValidationError('Default commission rate must be an integer between 0 and 10000 bps');
    }
  }

  if (input.defaultGstRate !== undefined && input.defaultGstRate !== null) {
    const gst = Number(input.defaultGstRate);
    if (!Number.isFinite(gst) || !isValidGstRate(gst)) {
      throw new ValidationError('Default GST rate must be one of: 0, 0.25, 3, 5, 12, 18, 28');
    }
  }

  if (input.sortOrder !== undefined && (!Number.isInteger(Number(input.sortOrder)) || Number(input.sortOrder) < 0)) {
    throw new ValidationError('Sort order must be a non-negative integer');
  }

  return { normalizedSlug };
};

export const validateBrandInput = (input: {
  name?: string;
  slug?: string;
  websiteUrl?: string | null;
}): { normalizedSlug?: string } => {
  if (input.name !== undefined && (!input.name || input.name.trim().length < 1)) {
    throw new ValidationError('Brand name is required');
  }

  let normalizedSlug: string | undefined;
  if (input.slug !== undefined || input.name !== undefined) {
    const rawSlug = input.slug?.trim() || (input.name ? slugifyCatalogName(input.name) : '');
    normalizedSlug = slugifyCatalogName(rawSlug);
    if (!normalizedSlug) {
      throw new ValidationError('Brand slug cannot be empty');
    }
  }

  if (input.websiteUrl !== undefined && input.websiteUrl !== null && input.websiteUrl.trim() !== '') {
    const trimmed = input.websiteUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      throw new ValidationError('Brand website URL must start with http:// or https://');
    }
  }

  return { normalizedSlug };
};
