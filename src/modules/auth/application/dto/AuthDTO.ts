import type { UserStatus } from '../../../users/domain/entities/User.js';

export interface RegisterInputDTO {
  email: string;
  password: string;
  role?: string;
  name: string;
  phone_number?: string;
  address?: string;
  avatar_url?: string;
  referralCode?: string;
}

export interface LoginInputDTO {
  email: string;
  password: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuthUserResponseDTO {
  id: string;
  email: string;
  role: string;
  status?: UserStatus;
  email_verified?: boolean;
  has_password?: boolean;
  linked_providers?: string[];
  name: string;
  phone_number?: string | null;
  address?: string | null;
  avatar_url?: string | null;
}

export interface LoginResultDTO {
  user: AuthUserResponseDTO;
  token: string;
  refreshToken?: string;
  sessionId?: string;
}

export interface RegisterResultDTO {
  user: AuthUserResponseDTO;
}
