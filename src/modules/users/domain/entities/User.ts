export type UserRole = 'admin' | 'shopkeeper' | 'user' | 'wholesaler';
export type UserStatus = 'active' | 'suspended' | 'banned';

export interface User {
  id: string;
  email: string;
  password?: string;
  role: UserRole;
  status?: UserStatus;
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
