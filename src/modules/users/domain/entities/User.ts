export type UserRole = 'admin' | 'shopkeeper' | 'user' | 'wholesaler';
export type UserStatus = 'active' | 'suspended' | 'banned' | 'deactivated';

export interface User {
  id: string;
  email: string;
  password?: string | null;
  role: UserRole;
  status?: UserStatus;
  emailVerified?: boolean;
  emailVerifiedAt?: Date | null;
  deactivatedAt?: Date | null;
  deactivationReason?: string | null;
  suspendedReason?: string | null;
  suspendedAt?: Date | null;
  suspendedBy?: string | null;
  lastLoginAt?: Date | null;
  createdAt?: Date;
}

export const sanitizeUser = (user: User): Omit<User, 'password'> => {
  const { password, ...sanitized } = user;
  return sanitized;
};
