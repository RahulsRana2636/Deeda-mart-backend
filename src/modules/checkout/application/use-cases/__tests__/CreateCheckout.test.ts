import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createPreviewCheckout } from '../CreateCheckout.js';
import type {
  CheckoutCartPort,
  CheckoutProductPort,
  CheckoutAddressPort,
} from '../../ports/CheckoutRepository.js';
import {
  NotFoundError,
  ForbiddenError,
} from '../../../../../shared/errors/DomainErrors.js';

describe('BE-01 & BE-02: CreateCheckout Address Validation & Read-Only Preview', () => {
  const dummyProduct = {
    id: 'prod-1',
    name: 'Sample Product',
    price: 100,
    discountPrice: 80,
    imageUrl: 'http://example.com/p1.png',
    availability: 'In Stock' as const,
    quantity: 10,
  };

  const dummyCartItem = {
    productId: 'prod-1',
    quantity: 2,
  };

  const userAddress = {
    id: 'addr-user-1',
    recipientName: 'Alice',
    phone: '9876543210',
    houseBuilding: '101',
    street: 'Main St',
    landmark: null,
    locality: null,
    village: null,
    city: 'Mumbai',
    district: null,
    state: 'Maharashtra',
    postalCode: '400001',
    country: 'India',
  };

  const createMockDeps = (overrides?: {
    cartItems?: any[];
    address?: any;
    defaultAddress?: any;
  }) => {
    const cartRepository: CheckoutCartPort = {
      getCartItems: async () => overrides?.cartItems ?? [dummyCartItem],
    };

    const productRepository: CheckoutProductPort = {
      getProductById: async () => dummyProduct,
    };

    const addressRepository: CheckoutAddressPort = {
      getAddressByIdForUser: async (_uId, aId) => (aId === userAddress.id ? userAddress : null),
      getAddressById: async (aId) => {
        if (overrides?.address !== undefined) {
          return overrides.address;
        }
        if (aId === userAddress.id) {
          return { ...userAddress, userId: 'user-1' };
        }
        if (aId === 'addr-other-user') {
          return { ...userAddress, id: 'addr-other-user', userId: 'user-2' };
        }
        return null;
      },
      getDefaultAddressForUser: async () => {
        return overrides?.defaultAddress !== undefined
          ? overrides.defaultAddress
          : userAddress;
      },
    };

    return { cartRepository, productRepository, addressRepository };
  };

  it('rejects an explicitly requested nonexistent address with NotFoundError', async () => {
    const deps = createMockDeps();
    const previewCheckout = createPreviewCheckout(deps);

    await assert.rejects(
      async () => {
        await previewCheckout('user-1', { addressId: 'nonexistent-uuid' });
      },
      (err: any) => {
        assert(err instanceof NotFoundError);
        assert.equal(err.statusCode, 404);
        assert.equal(err.message, 'Requested delivery address does not exist');
        return true;
      }
    );
  });

  it('rejects an address belonging to another customer with ForbiddenError', async () => {
    const deps = createMockDeps();
    const previewCheckout = createPreviewCheckout(deps);

    await assert.rejects(
      async () => {
        await previewCheckout('user-1', { addressId: 'addr-other-user' });
      },
      (err: any) => {
        assert(err instanceof ForbiddenError);
        assert.equal(err.statusCode, 403);
        assert.match(err.message, /Unauthorized delivery address/);
        return true;
      }
    );
  });

  it('uses default address when no address ID is supplied', async () => {
    let getDefaultCalled = false;
    const deps = createMockDeps({
      defaultAddress: { ...userAddress, id: 'default-addr' },
    });
    const origGetDefault = deps.addressRepository.getDefaultAddressForUser;
    deps.addressRepository.getDefaultAddressForUser = async (uId) => {
      getDefaultCalled = true;
      return origGetDefault(uId);
    };

    const previewCheckout = createPreviewCheckout(deps);
    const result = await previewCheckout('user-1', {});

    assert.equal(getDefaultCalled, true);
    assert.equal(result.address.id, 'default-addr');
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].availability, 'In Stock');
  });

  it('succeeds with requested address when valid and owned by user without falling back to default', async () => {
    let getDefaultCalled = false;
    const deps = createMockDeps();
    deps.addressRepository.getDefaultAddressForUser = async () => {
      getDefaultCalled = true;
      return null;
    };

    const previewCheckout = createPreviewCheckout(deps);
    const result = await previewCheckout('user-1', { addressId: userAddress.id });

    assert.equal(getDefaultCalled, false);
    assert.equal(result.address.id, userAddress.id);
  });

  it('throws NotFoundError when no address ID is supplied and user has no default address', async () => {
    const deps = createMockDeps({ defaultAddress: null });
    const previewCheckout = createPreviewCheckout(deps);

    await assert.rejects(
      async () => {
        await previewCheckout('user-1', {});
      },
      (err: any) => {
        assert(err instanceof NotFoundError);
        assert.match(err.message, /No delivery address found/);
        return true;
      }
    );
  });

  it('BE-02: verifies CheckoutAdapters does not write to database on address retrieval', async () => {
    let setDefaultCalls = 0;
    const mockRepo: any = {
      findByUserId: async () => [
        {
          id: 'addr-1',
          userId: 'user-1',
          recipientName: 'Alice',
          phone: '9876543210',
          houseBuilding: '101',
          street: 'Main',
          city: 'Mumbai',
          state: 'MH',
          postalCode: '400001',
          country: 'India',
          isDefault: false,
        },
      ],
      setDefault: async () => {
        setDefaultCalls++;
      },
    };

    const { createCheckoutAddressAdapter } = await import('../../../infrastructure/adapters/CheckoutAdapters.js');
    const adapter = createCheckoutAddressAdapter(mockRepo);

    const addr = await adapter.getDefaultAddressForUser('user-1');
    assert.ok(addr);
    assert.equal(addr.id, 'addr-1');
    assert.equal(setDefaultCalls, 0, 'setDefault must NOT be called during preview/retrieval!');
  });

  it('applies valid coupon discount in checkout preview and degrades gracefully on invalid coupon', async () => {
    const deps = createMockDeps();
    const previewCheckout = createPreviewCheckout({
      ...deps,
      couponPort: {
        evaluateCouponForCart: async ({ couponCode }) => {
          if (couponCode === 'SAVE30') {
            return {
              couponId: 'cpn-1',
              code: 'SAVE30',
              title: 'Flat ₹30 Off',
              description: null,
              scope: 'platform',
              fundedBy: 'platform',
              shopId: null,
              shopName: null,
              discountType: 'fixed',
              discountValue: 30,
              minOrderValue: 0,
              maxDiscountAmount: null,
              firstOrderOnly: false,
              isUserSpecific: false,
              eligibleSubtotal: 160,
              discountAmount: 30,
              allocations: [],
            };
          }
          throw new Error('Coupon expired');
        },
      },
    });

    const validRes = await previewCheckout('user-1', { couponCode: 'save30' });
    // originalSubtotal: 200, productDiscount: 40, couponDiscount: 30, itemTotal: 130, delivery: 50, total: 180
    assert.equal(validRes.summary.productDiscount, 40);
    assert.equal(validRes.summary.couponDiscount, 30);
    assert.equal(validRes.summary.discount, 70);
    assert.equal(validRes.summary.itemTotal, 130);
    assert.equal(validRes.summary.total, 180);
    assert.equal(validRes.summary.appliedCoupon?.code, 'SAVE30');

    const invalidRes = await previewCheckout('user-1', { couponCode: 'EXPIRED10' });
    assert.equal(invalidRes.summary.couponDiscount, 0);
    assert.equal(invalidRes.summary.appliedCoupon, null);
    assert.equal(invalidRes.summary.couponError, 'Coupon expired');
    assert.equal(invalidRes.summary.total, 210);
  });
});
