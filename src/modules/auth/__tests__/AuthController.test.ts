import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthController } from '../presentation/http/controllers/AuthController.js';
import { tokenService } from '../../../infrastructure/auth/TokenService.js';

const createMockResponse = () => {
  const cookiesSet: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
  const cookiesCleared: Array<{ name: string; options: Record<string, unknown> }> = [];
  let statusCode = 200;
  let body: any = null;

  const res: any = {
    cookie(name: string, value: string, options: Record<string, unknown>) {
      cookiesSet.push({ name, value, options });
      return res;
    },
    clearCookie(name: string, options: Record<string, unknown>) {
      cookiesCleared.push({ name, options });
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
  };

  return {
    res,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    cookiesSet,
    cookiesCleared,
  };
};

describe('AuthController cross-domain auth', () => {
  it('returns token in login JSON and sets httpOnly cookie', async () => {
    const controller = createAuthController({
      registerUser: async () => ({}),
      loginUser: async () => ({
        token: 'jwt-login-token',
        user: { id: 'user-1', email: 'test@example.com', role: 'user', name: 'Tester' },
      }),
      getCurrentUser: async () => ({}),
    });

    const mockRes = createMockResponse();
    await controller.login(
      { body: { email: 'test@example.com', password: 'secret' } } as any,
      mockRes.res,
      (err) => {
        if (err) throw err;
      },
    );

    assert.equal(mockRes.statusCode, 200);
    assert.equal(mockRes.body.token, 'jwt-login-token');
    assert.equal(mockRes.body.user.id, 'user-1');
    assert.equal(mockRes.cookiesSet.length, 1);
    assert.equal(mockRes.cookiesSet[0].name, 'token');
    assert.equal(mockRes.cookiesSet[0].value, 'jwt-login-token');
    assert.equal(mockRes.cookiesSet[0].options.httpOnly, true);
  });

  it('issues a verifiable short-lived socket token for authenticated users', async () => {
    const controller = createAuthController({
      registerUser: async () => ({}),
      loginUser: async () => ({}),
      getCurrentUser: async () => ({}),
    });

    const unauthRes = createMockResponse();
    await controller.getSocketToken({} as any, unauthRes.res, () => {});
    assert.equal(unauthRes.statusCode, 401);

    const authRes = createMockResponse();
    await controller.getSocketToken(
      { user: { id: 'user-99', role: 'shopkeeper' } } as any,
      authRes.res,
      (err) => {
        if (err) throw err;
      },
    );
    assert.equal(authRes.statusCode, 200);
    assert.ok(typeof authRes.body.token === 'string' && authRes.body.token.length > 10);

    const decoded = tokenService.verifyToken(authRes.body.token);
    assert.equal(decoded.id, 'user-99');
    assert.equal(decoded.role, 'shopkeeper');
  });

  it('clears auth cookie on logout with matching path and httpOnly flags', async () => {
    const controller = createAuthController({
      registerUser: async () => ({}),
      loginUser: async () => ({}),
      getCurrentUser: async () => ({}),
    });

    const mockRes = createMockResponse();
    await controller.logout({} as any, mockRes.res);
    assert.equal(mockRes.statusCode, 200);
    assert.equal(mockRes.cookiesCleared.length, 1);
    assert.equal(mockRes.cookiesCleared[0].name, 'token');
    assert.equal(mockRes.cookiesCleared[0].options.httpOnly, true);
    assert.equal(mockRes.cookiesCleared[0].options.path, '/');
  });
});
