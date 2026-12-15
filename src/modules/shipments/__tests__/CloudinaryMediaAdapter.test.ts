import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildCloudinarySignature,
  createCloudinaryMediaAdapter,
} from '../../../infrastructure/media/CloudinaryMediaAdapter.js';
import { ValidationError } from '../../../shared/errors/DomainErrors.js';

const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Phase 7: CloudinaryMediaAdapter', () => {
  it('computes sorted SHA-1 Cloudinary signature accurately', () => {
    const sig = buildCloudinarySignature(
      { timestamp: 1700000000, folder: 'deeda-mart/pod', public_id: 'pod_1' },
      'my_secret',
    );
    const expected = crypto
      .createHash('sha1')
      .update('folder=deeda-mart/pod&public_id=pod_1&timestamp=1700000000my_secret')
      .digest('hex');

    assert.equal(sig, expected);
  });

  it('throws ValidationError when credentials missing and mockFallback=false', async () => {
    const adapter = createCloudinaryMediaAdapter({
      cloudName: '',
      apiKey: '',
      apiSecret: '',
      mockFallback: false,
    });

    await assert.rejects(
      () => adapter.uploadImage({ dataUri: TINY_PNG_DATA_URI, folder: 'pod' }),
      (err) => err instanceof ValidationError,
    );
  });

  it('returns dev mock fallback image when credentials missing and mockFallback=true', async () => {
    const adapter = createCloudinaryMediaAdapter({
      cloudName: '',
      apiKey: '',
      apiSecret: '',
      baseFolder: 'deeda-mart',
      mockFallback: true,
    });

    const result = await adapter.uploadImage({
      dataUri: TINY_PNG_DATA_URI,
      folder: 'pod/ord-1',
      publicId: 'pod_test',
    });

    assert.equal(result.provider, 'mock_fallback');
    assert.equal(result.publicId, 'deeda-mart/pod/ord-1/pod_test');
    assert.ok(result.url.startsWith('data:image/svg+xml;base64,'));
  });

  it('uploads signed image payload to Cloudinary REST API when configured', async () => {
    let capturedUrl = '';
    const adapter = createCloudinaryMediaAdapter({
      cloudName: 'demo_cloud',
      apiKey: 'demo_key',
      apiSecret: 'demo_secret',
      baseFolder: 'deeda-mart',
      fetchFn: (async (url: string | URL) => {
        capturedUrl = String(url);
        return new Response(
          JSON.stringify({
            secure_url: 'https://res.cloudinary.com/demo_cloud/image/upload/v1/deeda-mart/pod/pod_1.png',
            public_id: 'deeda-mart/pod/pod_1',
            bytes: 128,
            format: 'png',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    const res = await adapter.uploadImage({
      dataUri: TINY_PNG_DATA_URI,
      folder: 'pod',
      publicId: 'pod_1',
    });

    assert.equal(capturedUrl, 'https://api.cloudinary.com/v1_1/demo_cloud/image/upload');
    assert.equal(res.provider, 'cloudinary');
    assert.equal(res.publicId, 'deeda-mart/pod/pod_1');
    assert.match(res.url, /^https:\/\/res\.cloudinary\.com\/demo_cloud/);
  });
});
