import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTokenService } from '../../../infrastructure/auth/TokenService.js';
import { redactSensitiveData } from '../../../shared/logger/Logger.js';
import { registerBodySchema } from '../presentation/http/validation/authSchemas.js';
import { createRefreshSessionUseCase } from '../application/use-cases/RefreshSession.js';
import { createMediaUseCases } from '../../media/application/use-cases/MediaUseCases.js';

describe('Phase 17 Security Controls', () => {
  it('hashes opaque refresh tokens deterministically with SHA-256', () => {
    const ts = createTokenService('test-secret-key-12345');
    const raw = ts.generateOpaqueToken(32);
    assert.equal(raw.length, 64);
    assert.equal(ts.hashToken(raw), ts.hashToken(raw));
    assert.notEqual(ts.hashToken(raw), raw);
  });

  it('redacts sensitive keys in logger payloads', () => {
    const redacted = redactSensitiveData({
      email: 'user@example.com',
      password: 'Password@123',
      nested: { refreshToken: 'abc', safeField: 'ok' },
    }) as Record<string, any>;

    assert.equal(redacted.email, 'user@example.com');
    assert.equal(redacted.password, '[REDACTED]');
    assert.equal(redacted.nested.refreshToken, '[REDACTED]');
    assert.equal(redacted.nested.safeField, 'ok');
  });

  it('enforces strong password policy via Zod schema', () => {
    const weak = registerBodySchema.safeParse({
      email: 'user@example.com',
      password: 'password',
      name: 'Test User',
    });
    assert.equal(weak.success, false);

    const strong = registerBodySchema.safeParse({
      email: 'user@example.com',
      password: 'Password@123',
      name: 'Test User',
    });
    assert.equal(strong.success, true);
  });

  it('revokes entire token family on refresh token reuse detection', async () => {
    const ts = createTokenService('test-secret-key-12345');
    let revokedFamily: string | null = null;
    let auditEvent: string | null = null;

    const refreshUseCase = createRefreshSessionUseCase({
      tokenService: ts,
      userRepository: {
        findById: async () => null,
      } as any,
      authSecurityRepository: {
        findSessionByRefreshHash: async () => ({
          id: 'sess-1',
          userId: 'user-1',
          refreshTokenHash: 'hash',
          tokenFamilyId: 'fam-99',
          userAgent: null,
          ipAddress: null,
          deviceLabel: null,
          lastActiveAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          revokedAt: new Date().toISOString(),
          revokedReason: 'rotated',
          createdAt: new Date().toISOString(),
        }),
        revokeSessionFamily: async (familyId: string) => {
          revokedFamily = familyId;
        },
        recordAuditLog: async (input: { eventType: string }) => {
          auditEvent = input.eventType;
        },
      } as any,
    });

    await assert.rejects(
      () => refreshUseCase({ refreshToken: 'replayed-token' }),
      /Security alert: session invalidated/,
    );
    assert.equal(revokedFamily, 'fam-99');
    assert.equal(auditEvent, 'REFRESH_TOKEN_REUSE_DETECTED');
  });

  it('rejects SVG data URIs and SSRF private IP URLs in MediaUseCases', async () => {
    const mediaUseCases = createMediaUseCases({
      mediaAssetRepository: {} as any,
      mediaStorage: {
        uploadImage: async () => {
          throw new Error('Should not reach storage');
        },
      } as any,
    });

    const svgBase64 = Buffer.from('<svg onload="alert(1)"></svg>').toString('base64');
    await assert.rejects(
      () =>
        mediaUseCases.uploadMediaAsset({
          imageDataUri: `data:image/svg+xml;base64,${svgBase64}`,
          folder: 'avatars',
        }),
      /Unsupported image MIME type/,
    );

    await assert.rejects(
      () =>
        mediaUseCases.uploadMediaAsset({
          imageUrl: 'http://169.254.169.254/latest/meta-data/',
          folder: 'products',
        }),
      /not permitted/,
    );
  });
});
