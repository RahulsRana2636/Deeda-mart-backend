import { User, UserRole, UserStatus } from '../../domain/entities/User.js';
import { Profile } from '../../domain/entities/Profile.js';

export interface UserWithProfileData {
  id: string;
  email: string;
  role: string;
  status?: UserStatus;
  suspended_reason?: string | null;
  suspended_at?: string | null;
  last_login_at?: string | null;
  name: string | null;
  phone_number: string | null;
  address: string | null;
  avatar_url: string | null;
  created_at?: string;
}

export interface AdminUserDetailData extends UserWithProfileData {
  ordersCount: number;
  totalSpend: number;
  shopsCount: number;
  addressesCount: number;
}

export interface CreateUserData {
  email: string;
  password?: string | null;
  role?: string;
  email_verified?: boolean;
  email_verified_at?: string | null;
}

export interface CreateProfileData {
  id: string;
  name: string;
  phone_number?: string;
  address?: string;
  avatar_url?: string;
}

export interface UpdateProfileData {
  name?: string;
  phone_number?: string | null;
  address?: string | null;
  avatar_url?: string | null;
  avatar_public_id?: string | null;
  avatar_media_asset_id?: string | null;
}

export interface AdminUpdateUserData {
  email?: string;
  role?: UserRole;
  name?: string;
  phone_number?: string | null;
  address?: string | null;
  avatar_url?: string | null;
}

export interface UserRepository {
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  findProfileById(id: string): Promise<Profile | null>;
  createUser(data: CreateUserData): Promise<User>;
  createProfile(data: CreateProfileData): Promise<Profile>;
  updateProfile(userId: string, data: UpdateProfileData): Promise<Profile>;
  findAllUsersWithProfiles(): Promise<UserWithProfileData[]>;
  findUserDetailById?(userId: string): Promise<AdminUserDetailData | null>;
  updateUserByAdmin?(userId: string, data: AdminUpdateUserData): Promise<UserWithProfileData>;
  updateUserStatus?(
    userId: string,
    status: UserStatus,
    reason: string | null,
    actorId: string,
  ): Promise<UserWithProfileData>;
  updateLastLogin?(userId: string): Promise<void>;
  updatePassword?(userId: string, hashedPassword: string): Promise<void>;
  markEmailVerified?(userId: string): Promise<void>;
  deactivateAccount?(userId: string, reason: string | null): Promise<void>;
  deleteUserById?(userId: string): Promise<void>;
  countUsers(): Promise<number>;
  countActiveUsers(): Promise<number>;
}
