import { User, UserRole, UserStatus } from '../../domain/entities/User.js';
import { Profile } from '../../domain/entities/Profile.js';

export const toDomainUser = (raw: any): User => ({
  id: raw.id,
  email: raw.email,
  password: raw.password ?? null,
  role: (raw.role || 'user') as UserRole,
  status: (raw.status || 'active') as UserStatus,
  emailVerified: Boolean(raw.email_verified),
  emailVerifiedAt: raw.email_verified_at ? new Date(raw.email_verified_at) : null,
  deactivatedAt: raw.deactivated_at ? new Date(raw.deactivated_at) : null,
  deactivationReason: raw.deactivation_reason ?? null,
  suspendedReason: raw.suspended_reason ?? null,
  suspendedAt: raw.suspended_at ? new Date(raw.suspended_at) : null,
  suspendedBy: raw.suspended_by ?? null,
  lastLoginAt: raw.last_login_at ? new Date(raw.last_login_at) : null,
  createdAt: raw.created_at ? new Date(raw.created_at) : undefined,
});

export const toDomainProfile = (raw: any): Profile => ({
  id: raw.id,
  name: raw.name || null,
  phoneNumber: raw.phone_number || null,
  address: raw.address || null,
  avatarUrl: raw.avatar_url || null,
  createdAt: raw.created_at ? new Date(raw.created_at) : undefined,
});

export const UserMapper = {
  toDomainUser,
  toDomainProfile,
};
