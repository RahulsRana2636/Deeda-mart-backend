import crypto from 'node:crypto';
import jwt, { Secret, SignOptions } from 'jsonwebtoken';
import { config } from '../../config/env.config.js';
import { AuthenticatedUserPayload } from '../../shared/types/common.types.js';

export interface ITokenService {
  generateToken(payload: AuthenticatedUserPayload, expiresIn?: string | number): string;
  verifyToken(token: string): AuthenticatedUserPayload;
  generateOpaqueToken(byteLength?: number): string;
  hashToken(rawToken: string): string;
}

export const createTokenService = (secret: Secret = config.JWT_SECRET): ITokenService => ({
  generateToken(
    payload: AuthenticatedUserPayload,
    expiresIn: string | number = config.ACCESS_TOKEN_TTL || '15m',
  ): string {
    const options: SignOptions = {
      algorithm: 'HS256',
      expiresIn: expiresIn as any,
    };
    return jwt.sign(payload, secret, options);
  },

  verifyToken(token: string): AuthenticatedUserPayload {
    return jwt.verify(token, secret, { algorithms: ['HS256'] }) as AuthenticatedUserPayload;
  },

  generateOpaqueToken(byteLength = 48): string {
    return crypto.randomBytes(byteLength).toString('hex');
  },

  hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  },
});

export const tokenService = createTokenService();
