import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogUseCases } from '../application/use-cases/CatalogUseCases.js';
import type { CatalogRepository } from '../application/ports/CatalogRepository.js';

const createInMemoryCatalogRepo = (): CatalogRepository => {
  const categories: any[] = [];
  const brands: any[] = [];

  return {
    listCategories: async () => categories,
    findCategoryById: async (id) => categories.find((c) => c.id === id) || null,
    createCategory: async (input) => {
      const created = {
        id: `cat-${categories.length + 1}`,
        ...input,
        description: input.description ?? null,
        parentId: input.parentId ?? null,
        icon: input.icon ?? null,
        imageUrl: input.imageUrl ?? null,
        defaultCommissionRateBps: input.defaultCommissionRateBps ?? null,
        defaultGstRate: input.defaultGstRate ?? null,
        sortOrder: input.sortOrder ?? 0,
        isActive: input.isActive !== false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      categories.push(created);
      return created;
    },
    updateCategory: async (id, input) => {
      const idx = categories.findIndex((c) => c.id === id);
      categories[idx] = { ...categories[idx], ...input };
      return categories[idx];
    },
    deleteCategory: async (id) => {
      const idx = categories.findIndex((c) => c.id === id);
      if (idx >= 0) categories.splice(idx, 1);
    },
    listBrands: async () => brands,
    findBrandById: async (id) => brands.find((b) => b.id === id) || null,
    createBrand: async (input) => {
      const created = {
        id: `brand-${brands.length + 1}`,
        ...input,
        description: input.description ?? null,
        logoUrl: input.logoUrl ?? null,
        websiteUrl: input.websiteUrl ?? null,
        isVerified: Boolean(input.isVerified),
        isActive: input.isActive !== false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      brands.push(created);
      return created;
    },
    updateBrand: async (id, input) => {
      const idx = brands.findIndex((b) => b.id === id);
      brands[idx] = { ...brands[idx], ...input };
      return brands[idx];
    },
    deleteBrand: async (id) => {
      const idx = brands.findIndex((b) => b.id === id);
      if (idx >= 0) brands.splice(idx, 1);
    },
  };
};

test('CatalogUseCases validates categories and brands cleanly', async () => {
  const catalog = createCatalogUseCases({ catalogRepository: createInMemoryCatalogRepo() });

  const cat = await catalog.createCategory({
    name: 'Home Appliances',
    defaultCommissionRateBps: 850,
    defaultGstRate: 18,
  });
  assert.equal(cat.slug, 'home-appliances');
  assert.equal(cat.defaultCommissionRateBps, 850);

  await assert.rejects(
    () => catalog.updateCategory(cat.id, { parentId: cat.id }),
    /cannot be its own parent/i,
  );

  await assert.rejects(
    () => catalog.createCategory({ name: 'Bad Tax', defaultGstRate: 15 }),
    /default gst rate/i,
  );

  const brand = await catalog.createBrand({
    name: 'Deeda Originals',
    websiteUrl: 'https://deedamart.com',
    isVerified: true,
  });
  assert.equal(brand.slug, 'deeda-originals');
  assert.equal(brand.isVerified, true);

  await assert.rejects(
    () => catalog.createBrand({ name: 'Bad URL', websiteUrl: 'ftp://invalid.com' }),
    /http:\/\/ or https:\/\//i,
  );
});
