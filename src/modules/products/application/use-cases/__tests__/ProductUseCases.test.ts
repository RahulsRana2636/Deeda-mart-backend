import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { validateProductInput } from '../../../domain/entities/Product.js';
import { createCreateProduct } from '../CreateProduct.js';
import { createUpdateProduct } from '../UpdateProduct.js';
import {
  ValidationError,
  NotFoundError,
  ForbiddenError,
} from '../../../../../shared/errors/DomainErrors.js';
import type { ProductRepository } from '../../ports/ProductRepository.js';
import type { ShopRepository } from '../../../../shops/application/ports/ShopRepository.js';

describe('BE-03: Product Pricing & Stock Validation', () => {
  it('throws ValidationError when product name is empty or missing', () => {
    assert.throws(
      () => validateProductInput({ name: '', price: 100, quantity: 10 }),
      (err: any) => err instanceof ValidationError && /Product name is required/.test(err.message)
    );
  });

  it('rejects product price <= 0 (price must be positive)', () => {
    assert.throws(
      () => validateProductInput({ name: 'Item', price: 0, quantity: 5 }),
      (err: any) => err instanceof ValidationError && /Product price must be greater than 0/.test(err.message)
    );

    assert.throws(
      () => validateProductInput({ name: 'Item', price: -50, quantity: 5 }),
      (err: any) => err instanceof ValidationError && /Product price must be greater than 0/.test(err.message)
    );
  });

  it('rejects negative discount price', () => {
    assert.throws(
      () => validateProductInput({ name: 'Item', price: 100, discount_price: -10, quantity: 5 }),
      (err: any) => err instanceof ValidationError && /Discount price cannot be negative/.test(err.message)
    );
  });

  it('rejects discount price exceeding regular price', () => {
    assert.throws(
      () => validateProductInput({ name: 'Item', price: 100, discount_price: 150, quantity: 5 }),
      (err: any) => err instanceof ValidationError && /Discount price cannot be greater than retail price/.test(err.message)
    );
  });

  it('rejects negative or fractional quantity', () => {
    assert.throws(
      () => validateProductInput({ name: 'Item', price: 100, quantity: -5 }),
      (err: any) => err instanceof ValidationError && /Product quantity must be a non-negative integer/.test(err.message)
    );

    assert.throws(
      () => validateProductInput({ name: 'Item', price: 100, quantity: 3.5 }),
      (err: any) => err instanceof ValidationError && /Product quantity must be a non-negative integer/.test(err.message)
    );
  });

  it('rejects In Stock availability when quantity is 0', () => {
    assert.throws(
      () => validateProductInput({ name: 'Item', price: 100, quantity: 0, availability: 'In Stock' }),
      (err: any) => err instanceof ValidationError && /Product cannot be marked 'In Stock' when quantity is 0/.test(err.message)
    );
  });

  it('allows valid pricing, positive price, discount <= price, and consistent stock', () => {
    assert.doesNotThrow(() => {
      validateProductInput({
        name: 'Valid Product',
        price: 200,
        discount_price: 150,
        quantity: 10,
        availability: 'In Stock',
      });
    });

    assert.doesNotThrow(() => {
      validateProductInput({
        name: 'Out of stock item',
        price: 200,
        discount_price: 0,
        quantity: 0,
        availability: 'Out of Stock',
      });
    });
  });
});

describe('BE-04: Product-to-Shop Integration (CreateProduct & UpdateProduct)', () => {
  const dummyShop = {
    id: 'shop-1',
    name: 'Rana Store',
    owner_id: 'owner-1',
    is_active: true,
  };

  const dummyInactiveShop = {
    id: 'shop-inactive',
    name: 'Closed Store',
    owner_id: 'owner-1',
    is_active: false,
  };

  const dummyOtherShop = {
    id: 'shop-2',
    name: 'Other Shop',
    owner_id: 'owner-2',
    is_active: true,
  };

  const createMockRepos = (overrides?: { existingProduct?: any }) => {
    const createdItems: any[] = [];
    const updatedItems: any[] = [];

    const productRepository: ProductRepository = {
      create: async (data: any) => {
        createdItems.push(data);
        return { id: 'prod-new', ...data };
      },
      findAll: async () => [],
      findById: async (id: string) => {
        if (overrides?.existingProduct) return overrides.existingProduct;
        return {
          id,
          name: 'Existing Prod',
          price: 500,
          discount_price: 400,
          quantity: 20,
          availability: 'In Stock',
          owner_id: 'owner-1',
          shop_id: 'shop-1',
        };
      },
      update: async (id: string, data: any) => {
        updatedItems.push({ id, ...data });
        return { id, ...data };
      },
      softDelete: async () => {},
      findByOwnerId: async () => [],
      findPaginatedForAdmin: async () => ({ data: [], pagination: { total: 0, currentPage: 1, limit: 10, totalPages: 0 } }),
      countActive: async () => 0,
    };

    const shopRepository: ShopRepository = {
      findById: async (id: string) => {
        if (id === 'shop-1') return dummyShop;
        if (id === 'shop-inactive') return dummyInactiveShop;
        if (id === 'shop-2') return dummyOtherShop;
        return null;
      },
      create: async () => {},
      findAll: async () => [],
      findByOwnerId: async () => [],
      update: async () => {},
      delete: async () => {},
      count: async () => 0,
    };

    return { productRepository, shopRepository, createdItems, updatedItems };
  };

  it('successfully creates product with valid shop_id belonging to owner', async () => {
    const { productRepository, shopRepository, createdItems } = createMockRepos();
    const createProduct = createCreateProduct({ productRepository, shopRepository });

    const result = await createProduct({
      name: 'New Product',
      price: 250,
      quantity: 5,
      availability: 'In Stock',
      owner_id: 'owner-1',
      shop_id: 'shop-1',
    });

    assert.equal(result.name, 'New Product');
    assert.equal(createdItems.length, 1);
    assert.equal(createdItems[0].shop_id, 'shop-1');
  });

  it('rejects product creation when shop does not exist', async () => {
    const { productRepository, shopRepository } = createMockRepos();
    const createProduct = createCreateProduct({ productRepository, shopRepository });

    await assert.rejects(
      async () => {
        await createProduct({
          name: 'New Product',
          price: 250,
          owner_id: 'owner-1',
          shop_id: 'nonexistent-shop',
        });
      },
      (err: any) => err instanceof NotFoundError && /Shop not found/.test(err.message)
    );
  });

  it('rejects product creation when shop belongs to another merchant', async () => {
    const { productRepository, shopRepository } = createMockRepos();
    const createProduct = createCreateProduct({ productRepository, shopRepository });

    await assert.rejects(
      async () => {
        await createProduct({
          name: 'New Product',
          price: 250,
          owner_id: 'owner-1',
          shop_id: 'shop-2', // belongs to owner-2
        });
      },
      (err: any) => err instanceof ForbiddenError && /Shop does not belong to the product owner/.test(err.message)
    );
  });

  it('rejects product creation when shop is inactive', async () => {
    const { productRepository, shopRepository } = createMockRepos();
    const createProduct = createCreateProduct({ productRepository, shopRepository });

    await assert.rejects(
      async () => {
        await createProduct({
          name: 'New Product',
          price: 250,
          owner_id: 'owner-1',
          shop_id: 'shop-inactive',
        });
      },
      (err: any) => err instanceof ValidationError && /Cannot assign product to an inactive shop/.test(err.message)
    );
  });

  it('rejects product update if another user attempts to modify it', async () => {
    const { productRepository, shopRepository } = createMockRepos();
    const updateProduct = createUpdateProduct({ productRepository, shopRepository });

    await assert.rejects(
      async () => {
        await updateProduct('prod-1', { price: 600 }, { id: 'attacker-user', role: 'shopkeeper' });
      },
      (err: any) => err instanceof ForbiddenError && /You do not own this product/.test(err.message)
    );
  });

  it('rejects product update if attempting to change product owner_id', async () => {
    const { productRepository, shopRepository } = createMockRepos();
    const updateProduct = createUpdateProduct({ productRepository, shopRepository });

    await assert.rejects(
      async () => {
        await updateProduct('prod-1', { owner_id: 'new-owner' } as any, { id: 'owner-1', role: 'shopkeeper' });
      },
      (err: any) => err instanceof ForbiddenError && /Product owner cannot be modified/.test(err.message)
    );
  });

  it('allows owner to update product and validates shop ownership on shop_id change', async () => {
    const { productRepository, shopRepository, updatedItems } = createMockRepos();
    const updateProduct = createUpdateProduct({ productRepository, shopRepository });

    // Update with another user's shop should fail
    await assert.rejects(
      async () => {
        await updateProduct('prod-1', { shop_id: 'shop-2' }, { id: 'owner-1', role: 'shopkeeper' });
      },
      (err: any) => err instanceof ForbiddenError && /Shop does not belong to the product owner/.test(err.message)
    );

    // Valid update
    const result = await updateProduct('prod-1', { price: 600, discount_price: 500 }, { id: 'owner-1', role: 'shopkeeper' });
    assert.equal(result.price, 600);
    assert.equal(updatedItems.length, 1);
  });
});
