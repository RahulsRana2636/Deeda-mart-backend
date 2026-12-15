import jwt, { Secret, SignOptions } from 'jsonwebtoken';
import { config } from '../../config/env.config.js';
import { AuthenticatedUserPayload } from '../../shared/types/common.types.js';

export interface ITokenService {
  generateToken(payload: AuthenticatedUserPayload, expiresIn?: string | number): string;
  verifyToken(token: string): AuthenticatedUserPayload;
}

export const createTokenService = (secret: Secret = config.JWT_SECRET): ITokenService => ({
  generateToken(payload: AuthenticatedUserPayload, expiresIn: string | number = '1d'): string {
    const options: SignOptions = {
      algorithm: 'HS256',
      expiresIn: expiresIn as any,
    };
    return jwt.sign(payload, secret, options);
  },

  verifyToken(token: string): AuthenticatedUserPayload {
    return jwt.verify(token, secret, { algorithms: ['HS256'] }) as AuthenticatedUserPayload;
  },
});

export const tokenService = createTokenService();
