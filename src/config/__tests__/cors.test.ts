import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCorsOptions, createCorsOriginValidator, isOriginAllowed } from '../cors.js';

describe('CORS origin policy', () => {
  it('allows non-browser requests without an Origin header', () => {
    assert.equal(
      isOriginAllowed(undefined, { allowedOrigins: ['https://deeda-mart.vercel.app'] }),
      true,
    );
  });

  it('normalizes trailing slashes on configured and incoming origins', () => {
    const policy = {
      allowedOrigins: ['https://deeda-mart.vercel.app/', 'http://localhost:3000/'],
    };

    assert.equal(isOriginAllowed('https://deeda-mart.vercel.app', policy), true);
    assert.equal(isOriginAllowed('https://deeda-mart.vercel.app/', policy), true);
    assert.equal(isOriginAllowed('http://localhost:3000', policy), true);
    assert.equal(isOriginAllowed('https://evil.example.com', policy), false);
  });

  it('only allows Vercel preview subdomains when allowVercelPreviewOrigins is enabled', () => {
    const disabledPolicy = {
      allowedOrigins: ['https://deeda-mart.vercel.app'],
      allowVercelPreviewOrigins: false,
    };
    const enabledPolicy = {
      allowedOrigins: ['https://deeda-mart.vercel.app'],
      allowVercelPreviewOrigins: true,
    };

    assert.equal(
      isOriginAllowed('https://deeda-mart-git-feat-user.vercel.app', disabledPolicy),
      false,
    );
    assert.equal(
      isOriginAllowed('https://deeda-mart-git-feat-user.vercel.app', enabledPolicy),
      true,
    );
    assert.equal(
      isOriginAllowed('http://deeda-mart-git-feat-user.vercel.app', enabledPolicy),
      false,
    );
    assert.equal(isOriginAllowed('https://vercel.app', enabledPolicy), false);
  });

  it('invokes validator callback with Error on disallowed origin', async () => {
    const validator = createCorsOriginValidator({
      allowedOrigins: ['https://deeda-mart.vercel.app'],
    });

    const allowedResult = await new Promise<{ err: Error | null; allow?: boolean }>((resolve) => {
      validator('https://deeda-mart.vercel.app', (err, allow) => resolve({ err, allow }));
    });
    assert.equal(allowedResult.err, null);
    assert.equal(allowedResult.allow, true);

    const blockedResult = await new Promise<{ err: Error | null; allow?: boolean }>((resolve) => {
      validator('https://attacker.example.com', (err, allow) => resolve({ err, allow }));
    });
    assert.ok(blockedResult.err instanceof Error);
    assert.match(blockedResult.err.message, /CORS policy/i);
  });

  it('includes required custom headers such as X-Search-Session and Idempotency-Key', () => {
    const options = createCorsOptions({
      allowedOrigins: ['https://deeda-mart-frontend.vercel.app'],
    });
    const allowed = Array.isArray(options.allowedHeaders) ? options.allowedHeaders : [];
    assert.ok(allowed.includes('X-Search-Session'));
    assert.ok(allowed.includes('Idempotency-Key'));
    assert.ok(allowed.includes('Authorization'));
  });
});
