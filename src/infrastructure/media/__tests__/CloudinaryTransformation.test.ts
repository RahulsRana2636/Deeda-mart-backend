import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCloudinarySrcSet,
  buildCloudinaryTransformedUrl,
  buildPresetDeliveryUrls,
  isCloudinaryDeliveryUrl,
} from '../cloudinaryUrl.js';
import { createCloudinaryMediaAdapter } from '../CloudinaryMediaAdapter.js';

describe('Cloudinary Optimization, Responsive Transforms & Signed Upload', () => {
  it('identifies Cloudinary delivery URLs and injects f_auto,q_auto presets without breaking versions', () => {
    const raw =
      'https://res.cloudinary.com/deeda-prod/image/upload/v1760000000/deeda-mart/products/shoe_1.jpg';

    assert.equal(isCloudinaryDeliveryUrl(raw), true);
    assert.equal(isCloudinaryDeliveryUrl('https://example.com/shoe.jpg'), false);

    const cardUrl = buildCloudinaryTransformedUrl(raw, 'product_card');
    assert.equal(
      cardUrl,
      'https://res.cloudinary.com/deeda-prod/image/upload/c_limit,w_480,h_480,f_auto,q_auto:good/v1760000000/deeda-mart/products/shoe_1.jpg',
    );

    const avatarUrl = buildCloudinaryTransformedUrl(raw, 'user_avatar');
    assert.match(avatarUrl, /c_fill,w_200,h_200,g_face,f_auto,q_auto:good/);

    // Re-transforming an already transformed URL replaces the transform cleanly instead of stacking
    const reTransformed = buildCloudinaryTransformedUrl(cardUrl, 'product_zoom');
    assert.equal(
      reTransformed,
      'https://res.cloudinary.com/deeda-prod/image/upload/c_limit,w_1800,h_1800,f_auto,q_auto:best/v1760000000/deeda-mart/products/shoe_1.jpg',
    );
  });

  it('builds responsive srcset widths and safely passes through mock data URIs and external URLs', () => {
    const raw =
      'https://res.cloudinary.com/deeda-prod/image/upload/v1/deeda-mart/cms/banners/hero.webp';
    const srcSet = buildCloudinarySrcSet(raw, 'hero_banner_desktop');
    assert.ok(srcSet);
    assert.match(srcSet!, /w_768.*768w/);
    assert.match(srcSet!, /w_1280.*1280w/);
    assert.match(srcSet!, /w_1600.*1600w/);

    const mockDataUri = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
    assert.equal(buildCloudinaryTransformedUrl(mockDataUri, 'product_card'), mockDataUri);
    assert.equal(buildCloudinarySrcSet(mockDataUri, 'product_card'), undefined);

    const external = 'https://cdn.example.org/banner.png';
    assert.equal(buildCloudinaryTransformedUrl(external, 'promo_banner'), external);
    assert.equal(buildCloudinarySrcSet(external, 'promo_banner'), undefined);

    const presets = buildPresetDeliveryUrls(raw);
    assert.ok(presets.product_thumb.includes('w_200'));
    assert.ok(presets.shop_banner.includes('w_1440'));
  });

  it('generates signed upload params when configured and supports mock fallback', () => {
    const configured = createCloudinaryMediaAdapter({
      cloudName: 'deeda-prod',
      apiKey: 'key_123',
      apiSecret: 'secret_xyz',
      baseFolder: 'deeda-mart',
      mockFallback: false,
    });

    const signed = configured.createSignedUploadParams?.({
      folder: 'products',
      publicId: 'prod_1',
    });
    assert.ok(signed);
    assert.equal(signed!.provider, 'cloudinary');
    assert.equal(signed!.folder, 'deeda-mart/products');
    assert.equal(signed!.publicId, 'prod_1');
    assert.ok(signed!.signature);
    assert.equal(
      signed!.uploadUrl,
      'https://api.cloudinary.com/v1_1/deeda-prod/image/upload',
    );

    const mock = createCloudinaryMediaAdapter({
      cloudName: '',
      apiKey: '',
      apiSecret: '',
      mockFallback: true,
    });
    const mockSigned = mock.createSignedUploadParams?.({ folder: 'shops/logos' });
    assert.equal(mockSigned?.provider, 'mock_fallback');
  });
});
