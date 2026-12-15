import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { extractCloudinaryPublicId } from '../CloudinaryMediaAdapter.js';
import {
  resolveEntityImageUrl,
  cleanupReplacedCloudinaryImage,
} from '../resolveMediaUrl.js';
import type { MediaStoragePort } from '../MediaStoragePort.js';
import { createCreateProduct } from '../../../modules/products/application/use-cases/CreateProduct.js';
import { createUpdateProduct } from '../../../modules/products/application/use-cases/UpdateProduct.js';
import { createCreateShop } from '../../../modules/shops/application/use-cases/CreateShop.js';
import { createUpdateShop } from '../../../modules/shops/application/use-cases/UpdateShop.js';
import { createDeleteShop } from '../../../modules/shops/application/use-cases/DeleteShop.js';
import { createCreateWholesaler } from '../../../modules/wholesalers/application/use-cases/CreateWholesaler.js';
import { createGetMyProfile } from '../../../modules/users/application/use-cases/GetMyProfile.js';
import { createUpdateMyProfile } from '../../../modules/users/application/use-cases/UpdateMyProfile.js';
import { createRegisterUser } from '../../../modules/auth/application/use-cases/RegisterUser.js';
import { ValidationError } from '../../../shared/errors/DomainErrors.js';
import type { ProductRepository } from '../../../modules/products/application/ports/ProductRepository.js';
import type { ShopRepository } from '../../../modules/shops/application/ports/ShopRepository.js';
import type { WholesalerRepository } from '../../../modules/wholesalers/application/ports/WholesalerRepository.js';
import type { UserRepository } from '../../../modules/users/application/ports/UserRepository.js';
import type { IPasswordHashPort } from '../../../modules/auth/application/ports/AuthPorts.js';

const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function createMockMediaStorage() {
  const uploads: Array<{ dataUri: string; folder: string; publicId?: string }> = [];
  const deletes: string[] = [];

  const mediaStorage: MediaStoragePort = {
    isConfigured: () => true,
    uploadImage: async (input) => {
      uploads.push({
        dataUri: input.dataUri || '',
        folder: input.folder || '',
        publicId: input.publicId,
      });
      return {
        url: `https://res.cloudinary.com/deeda-test/image/upload/v1700000000/deeda-mart/${input.folder || ''}/${input.publicId || 'asset'}.png`,
        publicId: `deeda-mart/${input.folder || ''}/${input.publicId || 'asset'}`,
        provider: 'cloudinary',
        bytes: 128,
        format: 'png',
      };
    },
    deleteImage: async (publicId: string) => {
      deletes.push(publicId);
      return true;
    },
  };

  return { mediaStorage, uploads, deletes };
}

describe('Unified Cloudinary Media Helpers', () => {
  it('extracts publicId accurately from Cloudinary delivery URLs', () => {
    const publicId = extractCloudinaryPublicId(
      'https://res.cloudinary.com/deeda-test/image/upload/v1765445000/deeda-mart/products/prod_123.webp',
      'deeda-test',
    );
    assert.equal(publicId, 'deeda-mart/products/prod_123');

    const withTransforms = extractCloudinaryPublicId(
      'https://res.cloudinary.com/deeda-test/image/upload/c_fill,w_400/v1765445000/deeda-mart/avatars/avatar_1.png',
      'deeda-test',
    );
    assert.equal(withTransforms, 'deeda-mart/avatars/avatar_1');

    assert.equal(
      extractCloudinaryPublicId('https://example.com/other.png', 'deeda-test'),
      null,
    );
    assert.equal(
      extractCloudinaryPublicId(
        'https://res.cloudinary.com/other-cloud/image/upload/v1/deeda-mart/products/a.png',
        'deeda-test',
      ),
      null,
    );
  });

  it('resolveEntityImageUrl uploads data:image/* URIs, keeps https:// URLs, and rejects unsafe schemes', async () => {
    const { mediaStorage, uploads } = createMockMediaStorage();

    const uploadedUrl = await resolveEntityImageUrl({
      value: TINY_PNG_DATA_URI,
      folder: 'products',
      publicIdPrefix: 'prod',
      mediaStorage,
    });
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].folder, 'products');
    assert.match(uploadedUrl || '', /^https:\/\/res\.cloudinary\.com\/deeda-test/);

    const externalUrl = await resolveEntityImageUrl({
      value: '  https://cdn.example.com/item.jpg  ',
      folder: 'products',
      mediaStorage,
    });
    assert.equal(externalUrl, 'https://cdn.example.com/item.jpg');
    assert.equal(uploads.length, 1);

    await assert.rejects(
      () =>
        resolveEntityImageUrl({
          value: 'javascript:alert(1)',
          folder: 'products',
          mediaStorage,
        }),
      (err) => err instanceof ValidationError,
    );
  });

  it('cleanupReplacedCloudinaryImage deletes previous Cloudinary URL when replaced or removed', async () => {
    const { mediaStorage, deletes } = createMockMediaStorage();

    await cleanupReplacedCloudinaryImage({
      previousUrl:
        'https://res.cloudinary.com/deeda-test/image/upload/v1/deeda-mart/shops/shop_old.png',
      nextUrl:
        'https://res.cloudinary.com/deeda-test/image/upload/v2/deeda-mart/shops/shop_new.png',
      cloudName: 'deeda-test',
      mediaStorage,
    });
    assert.deepEqual(deletes, ['deeda-mart/shops/shop_old']);

    // Unchanged URL does not trigger delete
    await cleanupReplacedCloudinaryImage({
      previousUrl:
        'https://res.cloudinary.com/deeda-test/image/upload/v2/deeda-mart/shops/shop_new.png',
      nextUrl:
        'https://res.cloudinary.com/deeda-test/image/upload/v2/deeda-mart/shops/shop_new.png',
      cloudName: 'deeda-test',
      mediaStorage,
    });
    assert.equal(deletes.length, 1);
  });
});

describe('Deferred Upload & Cleanup across Products, Shops & Wholesalers', () => {
  const createProductRepo = (existing?: any): ProductRepository => ({
    create: async (data) => ({ id: 'prod-1', ...data }),
    findAll: async () => [],
    findById: async () => existing ?? null,
    update: async (id, data) => ({ ...(existing || {}), id, ...data }),
    softDelete: async () => {},
    findByOwnerId: async () => [],
    findPaginatedForAdmin: async () => ({
      data: [],
      pagination: { total: 0, currentPage: 1, limit: 10, totalPages: 0 },
    }),
    countActive: async () => 0,
  });

  const createShopRepo = (existing?: any): ShopRepository => ({
    create: async (data: any) => ({ id: 'shop-1', ...data }),
    findAll: async () => [],
    findById: async (id: string) =>
      existing !== undefined
        ? existing
        : { id, name: 'Shop One', owner_id: 'owner-1', is_active: true, banner_url: '' },
    findByOwnerId: async () => [],
    update: async (id: string, data: any) => ({ ...(existing || {}), id, ...data }),
    delete: async () => {},
    count: async () => 0,
  });

  it('does NOT upload product image to Cloudinary if product validation fails', async () => {
    const { mediaStorage, uploads } = createMockMediaStorage();
    const createProduct = createCreateProduct({
      productRepository: createProductRepo(),
      shopRepository: createShopRepo(),
      mediaStorage,
    });

    await assert.rejects(
      () =>
        createProduct({
          name: 'Bad Product',
          price: -10,
          quantity: 5,
          owner_id: 'owner-1',
          shop_id: 'shop-1',
          image_url: TINY_PNG_DATA_URI,
        }),
      (err) => err instanceof ValidationError,
    );

    assert.equal(uploads.length, 0);
  });

  it('uploads product image to products folder after validation passes and cleans up on update', async () => {
    const { mediaStorage, uploads, deletes } = createMockMediaStorage();
    const productRepo = createProductRepo({
      id: 'prod-1',
      name: 'Rice',
      price: 100,
      quantity: 10,
      owner_id: 'owner-1',
      shop_id: 'shop-1',
      image_url:
        'https://res.cloudinary.com/deeda-test/image/upload/v1/deeda-mart/products/old_prod.png',
    });

    const createProduct = createCreateProduct({
      productRepository: productRepo,
      shopRepository: createShopRepo(),
      mediaStorage,
    });

    const created = await createProduct({
      name: 'Basmati Rice',
      price: 250,
      quantity: 12,
      owner_id: 'owner-1',
      shop_id: 'shop-1',
      image_url: TINY_PNG_DATA_URI,
    });

    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].folder, 'products');
    assert.match(created.image_url, /deeda-mart\/products\//);

    const updateProduct = createUpdateProduct({
      productRepository: productRepo,
      shopRepository: createShopRepo(),
      mediaStorage,
      cloudinaryCloudName: 'deeda-test',
    });

    const updated = await updateProduct(
      'prod-1',
      { image_url: TINY_PNG_DATA_URI },
      { id: 'owner-1', role: 'shopkeeper' },
    );

    assert.equal(uploads.length, 2);
    assert.match(updated.image_url, /deeda-mart\/products\//);
    assert.deepEqual(deletes, ['deeda-mart/products/old_prod']);
  });

  it('does NOT upload shop banner if shop validation fails, and cleans up on update/delete', async () => {
    const { mediaStorage, uploads, deletes } = createMockMediaStorage();
    const existingShop = {
      id: 'shop-1',
      name: 'Fresh Mart',
      owner_id: 'owner-1',
      is_active: true,
      banner_url:
        'https://res.cloudinary.com/deeda-test/image/upload/v1/deeda-mart/shops/old_banner.png',
    };
    const shopRepo = createShopRepo(existingShop);

    const createShop = createCreateShop({
      shopRepository: shopRepo,
      mediaStorage,
    });

    await assert.rejects(
      () =>
        createShop({
          name: '   ',
          owner_id: 'owner-1',
          banner_url: TINY_PNG_DATA_URI,
        }),
      (err) => err instanceof ValidationError,
    );
    assert.equal(uploads.length, 0);

    const updateShop = createUpdateShop({
      shopRepository: shopRepo,
      mediaStorage,
      cloudinaryCloudName: 'deeda-test',
    });
    const updatedShop = await updateShop('shop-1', { banner_url: TINY_PNG_DATA_URI });
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].folder, 'shops');
    assert.match(updatedShop.banner_url, /deeda-mart\/shops\//);
    assert.deepEqual(deletes, ['deeda-mart/shops/old_banner']);

    const deleteShop = createDeleteShop({
      shopRepository: shopRepo,
      mediaStorage,
      cloudinaryCloudName: 'deeda-test',
    });
    await deleteShop('shop-1');
    assert.deepEqual(deletes, [
      'deeda-mart/shops/old_banner',
      'deeda-mart/shops/old_banner',
    ]);
  });

  it('uploads wholesaler banner to wholesalers folder only after required validation passes', async () => {
    const { mediaStorage, uploads } = createMockMediaStorage();
    const wholesalerRepo: WholesalerRepository = {
      create: async (data) => ({ id: 'ws-1', ...data }),
      findAll: async () => [],
      count: async () => 0,
    };

    const createWholesaler = createCreateWholesaler({
      wholesalerRepository: wholesalerRepo,
      mediaStorage,
    });

    await assert.rejects(
      () =>
        createWholesaler({
          business_name: '   ',
          location: 'Mohali',
          banner_url: TINY_PNG_DATA_URI,
        }),
      (err) => err instanceof ValidationError,
    );
    assert.equal(uploads.length, 0);

    const created = await createWholesaler({
      business_name: 'Wholesale Hub',
      location: 'Mohali',
      owner_id: 'owner-1',
      banner_url: TINY_PNG_DATA_URI,
    });
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].folder, 'wholesalers');
    assert.match(created.banner_url, /deeda-mart\/wholesalers\//);
  });
});

describe('User Profile, Avatar Upload/Cleanup & Image-Free Signup', () => {
  function createMockUserRepo(initialAvatarUrl: string | null = null) {
    let profile = {
      id: 'user-1',
      name: 'Rahul Rana',
      phoneNumber: '9999988888' as string | null,
      address: 'Mohali' as string | null,
      avatarUrl: initialAvatarUrl,
    };

    const userRecord = {
      id: 'user-1',
      email: 'rahul@example.com',
      password: 'hashed-password',
      role: 'user' as const,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    };

    const userRepository: UserRepository = {
      findByEmail: async () => null,
      findById: async (id: string) => (id === 'user-1' ? userRecord : null),
      createUser: async (data) => ({
        id: 'user-new',
        email: data.email,
        role: (data.role as 'user') || 'user',
        createdAt: new Date('2026-12-06T00:00:00Z'),
      }),
      createProfile: async (data) => ({
        id: data.id,
        name: data.name,
        phoneNumber: data.phone_number ?? null,
        address: data.address ?? null,
        avatarUrl: data.avatar_url ?? null,
      }),
      findProfileById: async (id: string) => (id === 'user-1' ? profile : null),
      updateProfile: async (id: string, data) => {
        assert.equal(id, 'user-1');
        profile = {
          ...profile,
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.phone_number !== undefined ? { phoneNumber: data.phone_number } : {}),
          ...(data.address !== undefined ? { address: data.address } : {}),
          ...(data.avatar_url !== undefined ? { avatarUrl: data.avatar_url } : {}),
        };
        return profile;
      },
      findAllUsersWithProfiles: async () => [],
      countUsers: async () => 1,
      countActiveUsers: async () => 1,
    };

    return { userRepository };
  }

  it('GetMyProfile and UpdateMyProfile upload avatar to avatars folder, cleanup previous avatar, and support removal', async () => {
    const { mediaStorage, uploads, deletes } = createMockMediaStorage();
    const { userRepository } = createMockUserRepo(
      'https://res.cloudinary.com/deeda-test/image/upload/v1/deeda-mart/avatars/old_avatar.png',
    );

    const getMyProfile = createGetMyProfile({ userRepository });
    const initial = await getMyProfile('user-1');
    assert.equal(initial.email, 'rahul@example.com');
    assert.match(initial.avatar_url || '', /old_avatar\.png/);

    const updateMyProfile = createUpdateMyProfile({
      userRepository,
      mediaStorage,
      cloudinaryCloudName: 'deeda-test',
    });

    const updated = await updateMyProfile({
      userId: 'user-1',
      name: 'Rahul S. Rana',
      phone_number: '9876543210',
      address: 'Sector 70, Mohali',
      avatar_url: TINY_PNG_DATA_URI,
    });

    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].folder, 'avatars');
    assert.equal(updated.name, 'Rahul S. Rana');
    assert.equal(updated.phone_number, '9876543210');
    assert.match(updated.avatar_url || '', /deeda-mart\/avatars\//);
    assert.deepEqual(deletes, ['deeda-mart/avatars/old_avatar']);

    const removed = await updateMyProfile({
      userId: 'user-1',
      avatar_url: null,
    });
    assert.equal(removed.avatar_url, null);
    assert.equal(deletes.length, 2);
  });

  it('RegisterUser succeeds without any avatar image and only resolves avatar if explicitly supplied', async () => {
    const { mediaStorage, uploads } = createMockMediaStorage();
    const { userRepository } = createMockUserRepo();

    const passwordHasher: IPasswordHashPort = {
      hash: async () => 'hashed',
      compare: async () => true,
    };

    const registerUser = createRegisterUser({
      userRepository,
      passwordHasher,
      mediaStorage,
    });

    const signupResult = await registerUser({
      name: 'New Buyer',
      email: 'buyer@example.com',
      password: 'Password123!',
    });

    assert.equal(uploads.length, 0);
    assert.equal(signupResult.user.avatar_url, null);
  });
});
