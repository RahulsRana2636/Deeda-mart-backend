import bcrypt from 'bcryptjs';

export interface IPasswordHasher {
  hash(plainText: string, saltRounds?: number): Promise<string>;
  compare(plainText: string, hashed: string): Promise<boolean>;
}

export const createPasswordHasher = (): IPasswordHasher => ({
  async hash(plainText: string, saltRounds = 10): Promise<string> {
    return bcrypt.hash(plainText, saltRounds);
  },

  async compare(plainText: string, hashed: string): Promise<boolean> {
    return bcrypt.compare(plainText, hashed);
  },
});

export const passwordHasher = createPasswordHasher();
