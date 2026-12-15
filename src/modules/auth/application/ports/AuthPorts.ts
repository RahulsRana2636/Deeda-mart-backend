import { AuthenticatedUserPayload } from '../../../../shared/types/common.types.js';

export interface IAuthTokenPort {
  generateToken(payload: AuthenticatedUserPayload, expiresIn?: string | number): string;
  verifyToken(token: string): AuthenticatedUserPayload;
}

export interface IPasswordHashPort {
  hash(plainText: string, saltRounds?: number): Promise<string>;
  compare(plainText: string, hashed: string): Promise<boolean>;
}
