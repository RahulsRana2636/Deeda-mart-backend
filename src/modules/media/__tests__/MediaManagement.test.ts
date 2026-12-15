import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { MediaStoragePort } from '../../../infrastructure/media/MediaStoragePort.js';
import type { MediaAsset } from '../domain/entities/MediaAsset.js';
import type { MediaAssetRepository } from '../application/ports/MediaAssetRepository.js';
import { createMediaUseCases } from '../application/use-cases/MediaUseCases.js';
import { createCreateProduct } from '../../products/application/use-cases/CreateProduct.js';
import { createUpdateProduct } from '../../products/application/use-cases/UpdateProduct.js';
import { createProductImagesUseCases } from '../../products/application/use-cases/ProductImagesUseCases.js';
import { createShopGalleryUseCases } from '../../shops/application/use-cases/ShopGalleryUseCases.js';
import type {
  ProductImageRecord,
  ProductRepository,
  UpsertProductImageRow,
} from '../../products/application/ports/ProductRepository.js';
import type {
  ShopGalleryImageRecord,
  ShopRepository,
  UpsertShopGalleryImageRow,
} from '../../shops/application/ports/ShopRepository.js';
import { ForbiddenError, ValidationError } from '../../../shared/errors/DomainErrors.js';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function createFakeMediaStorage(): {
  mediaStorage: MediaStoragePort;
  deletedIds: string[];
} {
  let seq = 0;
  const deletedIds: string[] = [];
  const mediaStorage: MediaStoragePort = {
    isConfigured: () => true,
    uploadImage: async (input) => {
      seq += 1;
      const pid = `deeda-mart/${input.folder}/${input.publicId || `asset_${seq}`}`;
      return {
        url: `https://res.cloudinary.com/deeda-test/image/upload/v1760000000/${pid}.png`,
        publicId: pid,
        provider: 'cloudinary',
        bytes: 2048,
        format: 'png',
        width: 800,
        height: 600,
        resourceType: 'image',
      };
    },
    deleteImage: async (publicId) => {
      deletedIds.push(publicId);
      return true;
    },
    createSignedUploadParams: ({ folder, publicId }) => ({
      provider: 'cloudinary',
      cloudName: 'deeda-test',
      apiKey: 'api_key',
      timestamp: 1760000000,
      signature: 'sig_abc',
      folder: `deeda-mart/${folder}`,
      publicId: publicId || 'signed_1',
      uploadUrl: 'https://api.cloudinary.com/v1_1/deeda-test/image/upload',
    }),
  };
  return { mediaStorage, deletedIds };
}

function createInMemoryMediaAssetRepo(): {
  repo: MediaAssetRepository;
  store: MediaAsset[];
} {
  const store: MediaAsset[] = [];
  let seq = 0;

  const repo: MediaAssetRepository = {
    create: async (input) => {
      seq += 1;
      const now = new Date().toISOString();
      const row: MediaAsset = {
        id: `asset-${seq}`,
        publicId: input.publicId ?? null,
        secureUrl: input.secureUrl,
        assetId: input.assetId ?? null,
        provider: input.provider,
        folder: input.folder,
        resourceType: input.resourceType || 'image',
        format: input.format ?? null,
        width: input.width ?? null,
        height: input.height ?? null,
        bytes: input.bytes ?? null,
        altText: input.altText ?? null,
        entityType: input.entityType || 'unassigned',
        entityId: input.entityId ?? null,
        slot: input.slot ?? null,
        uploadedBy: input.uploadedBy ?? null,
        isActive: true,
        metadata: input.metadata || {},
        createdAt: now,
        updatedAt: now,
      };
      store.push(row);
      return row;
    },
    findById: async (id) => store.find((a) => a.id === id && a.isActive) || null,
    findByPublicId: async (publicId) =>
      store.find((a) => a.publicId === publicId && a.isActive) || null,
    list: async (params) => {
      const filtered = store.filter(
        (a) =>
          a.isActive &&
          (!params.entityType || params.entityType === 'all' || a.entityType === params.entityType),
      );
      return {
        items: filtered,
        total: filtered.length,
        page: 1,
        limit: 24,
        totalPages: 1,
        summary: {
          totalAssets: filtered.length,
          totalBytes: filtered.reduce((acc, item) => acc + (item.bytes || 0), 0),
          byEntityType: {},
          byProvider: {},
        },
      };
    },
    updateMetadata: async (id, patch) => {
      const target = store.find((a) => a.id === id && a.isActive);
      if (!target) throw new Error('Not found');
      if (patch.altText !== undefined) target.altText = patch.altText;
      if (patch.entityType !== undefined) target.entityType = patch.entityType;
      return target;
    },
    deactivate: async (id) => {
      const target = store.find((a) => a.id === id);
      if (target) target.isActive = false;
    },
  };
  return { repo, store };
}

describe('Phase 15 Media Management Module & Multi-Image Galleries', () => {
  it('uploads media assets, saves metadata in repository, and cleans up on delete', async () => {
    const { mediaStorage, deletedIds } = createFakeMediaStorage();
    const { repo, store } = createInMemoryMediaAssetRepo();
    const mediaUseCases = createMediaUseCases({
      mediaAssetRepository: repo,
      mediaStorage,
      cloudinaryCloudName: 'deeda-test',
    });

    const result = await mediaUseCases.uploadMediaAsset({
      imageDataUri: TINY_PNG,
      folder: 'products',
      altText: 'Wireless Headphones Front View',
      entityType: 'product',
      slot: 'primary',
      uploadedBy: 'user-1',
    });

    assert.equal(store.length, 1);
    assert.equal(result.asset.width, 800);
    assert.equal(result.asset.height, 600);
    assert.equal(result.asset.altText, 'Wireless Headphones Front View');
    assert.match(result.deliveryUrls.product_card, /w_480,h_480,f_auto,q_auto:good/);

    // Ownership guard on delete
    await assert.rejects(
      () => mediaUseCases.deleteMediaAsset(result.asset.id, { id: 'other-user', role: 'user' }),
      (err) => err instanceof ForbiddenError,
    );

    await mediaUseCases.deleteMediaAsset(result.asset.id, { id: 'user-1', role: 'shopkeeper' });
    assert.equal(deletedIds.length, 1);
    assert.equal(store[0].isActive, false);
  });

  it('supports multiple product images, primary enforcement, ordering, alt text, and cleanup', async () => {
    const { mediaStorage, deletedIds } = createFakeMediaStorage();
    const { repo: mediaRepo, store: assetStore } = createInMemoryMediaAssetRepo();
    const mediaUseCases = createMediaUseCases({
      mediaAssetRepository: mediaRepo,
      mediaStorage,
      cloudinaryCloudName: 'deeda-test',
    });

    const products = new Map<string, any>();
    const productImages = new Map<string, ProductImageRecord[]>();
    let imgSeq = 0;

    const productRepository: ProductRepository = {
      create: async (data) => {
        const row = { id: 'prod-1', ...data };
        products.set(row.id, row);
        return [row];
      },
      findAll: async () => Array.from(products.values()),
      findById: async (id) => {
        const p = products.get(id);
        return p ? { ...p, images: productImages.get(id) || [] } : null;
      },
      update: async (id, data) => {
        const next = { ...products.get(id), ...data };
        products.set(id, next);
        return next;
      },
      softDelete: async () => {},
      findByOwnerId: async () => [],
      findPaginatedForAdmin: async () => ({
        data: [],
        pagination: { total: 0, currentPage: 1, limit: 10, totalPages: 0 },
      }),
      countActive: async () => 1,
      listProductImages: async (pid) => productImages.get(pid) || [],
      replaceProductImages: async (pid, rows: UpsertProductImageRow[]) => {
        const saved: ProductImageRecord[] = rows.map((r) => ({
          id: `pimg-${++imgSeq}`,
          product_id: pid,
          ...r,
        }));
        productImages.set(pid, saved);
        return saved;
      },
      reorderProductImages: async (pid, orderedIds) => {
        const list = productImages.get(pid) || [];
        const map = new Map(list.map((i) => [i.id, i]));
        const reordered = orderedIds
          .map((id, idx) => {
            const item = map.get(id);
            return item ? { ...item, sort_order: idx } : null;
          })
          .filter(Boolean) as ProductImageRecord[];
        productImages.set(pid, reordered);
        return reordered;
      },
      updateProductImage: async (pid, imgId, patch) => {
        const list = productImages.get(pid) || [];
        const updated = list.map((img) => {
          if (patch.is_primary && img.id !== imgId) return { ...img, is_primary: false };
          if (img.id === imgId) return { ...img, ...patch };
          return img;
        });
        productImages.set(pid, updated);
        return updated.find((i) => i.id === imgId)!;
      },
      deleteProductImage: async (pid, imgId) => {
        const list = productImages.get(pid) || [];
        const target = list.find((i) => i.id === imgId) || null;
        productImages.set(
          pid,
          list.filter((i) => i.id !== imgId),
        );
        return target;
      },
    };

    const shopRepository: ShopRepository = {
      create: async (d) => d,
      findAll: async () => [],
      findById: async () => ({ id: 'shop-1', owner_id: 'seller-1', is_active: true }),
      findByOwnerId: async () => [],
      update: async (_id, d) => d,
      delete: async () => {},
      count: async () => 1,
    };

    const createProduct = createCreateProduct({
      productRepository,
      shopRepository,
      mediaStorage,
      mediaUseCases,
    });
    const updateProduct = createUpdateProduct({
      productRepository,
      shopRepository,
      mediaStorage,
      mediaUseCases,
      cloudinaryCloudName: 'deeda-test',
    });
    const productImagesUseCases = createProductImagesUseCases({
      productRepository,
      mediaStorage,
      mediaUseCases,
      cloudinaryCloudName: 'deeda-test',
    });

    // Create product with 2 images (second marked primary)
    const created = await createProduct({
      name: 'Studio Headphones',
      price: 4999,
      quantity: 10,
      owner_id: 'seller-1',
      shop_id: 'shop-1',
      images: [
        { imageDataUri: TINY_PNG, alt_text: 'Side angle', is_primary: false, sort_order: 0 },
        { imageDataUri: TINY_PNG, alt_text: 'Hero front view', is_primary: true, sort_order: 1 },
      ],
    });

    assert.equal(created[0].images.length, 2);
    assert.equal(created[0].images[1].is_primary, true);
    assert.equal(created[0].image_url, created[0].images[1].image_url);
    assert.equal(assetStore.length, 2);

    // Reorder images & change primary
    const firstImgId = created[0].images[0].id;
    const secondImgId = created[0].images[1].id;
    const reordered = await productImagesUseCases.reorderImages(
      'prod-1',
      [secondImgId, firstImgId],
      { id: 'seller-1', role: 'shopkeeper' },
    );
    assert.equal(reordered[0].id, secondImgId);

    // Update product replacing with 1 external URL cleans up previous 2 Cloudinary URLs
    await updateProduct(
      'prod-1',
      {
        images: [{ image_url: 'https://cdn.example.com/new.webp', alt_text: 'Updated view' }],
      },
      { id: 'seller-1', role: 'shopkeeper' },
    );
    assert.equal(deletedIds.length, 2);
  });

  it('enforces shop gallery limits and ownership checks', async () => {
    const { mediaStorage } = createFakeMediaStorage();
    const gallery: ShopGalleryImageRecord[] = [];
    const shopRepository: ShopRepository = {
      create: async (d) => d,
      findAll: async () => [],
      findById: async (id) => ({ id, name: 'Tech Hub', owner_id: 'owner-1', is_active: true }),
      findByOwnerId: async () => [],
      update: async (_id, d) => d,
      delete: async () => {},
      count: async () => 1,
      listShopGallery: async () => gallery,
      addShopGalleryImage: async (shopId, img: UpsertShopGalleryImageRow) => {
        const rec: ShopGalleryImageRecord = {
          id: `sg-${gallery.length + 1}`,
          shop_id: shopId,
          ...img,
        };
        gallery.push(rec);
        return rec;
      },
    };

    const shopGallery = createShopGalleryUseCases({ shopRepository, mediaStorage });

    await assert.rejects(
      () =>
        shopGallery.addImages(
          'shop-1',
          [{ imageDataUri: TINY_PNG }],
          { id: 'intruder', role: 'shopkeeper' },
        ),
      (err) => err instanceof ForbiddenError,
    );

    const added = await shopGallery.addImages(
      'shop-1',
      [{ imageDataUri: TINY_PNG, caption: 'Showroom floor' }],
      { id: 'owner-1', role: 'shopkeeper' },
    );
    assert.equal(added.length, 1);
    assert.equal(added[0].caption, 'Showroom floor');

    await assert.rejects(
      () =>
        shopGallery.addImages(
          'shop-1',
          Array.from({ length: 12 }, () => ({ imageDataUri: TINY_PNG })),
          { id: 'owner-1', role: 'shopkeeper' },
        ),
      (err) => err instanceof ValidationError,
    );
  });
});
