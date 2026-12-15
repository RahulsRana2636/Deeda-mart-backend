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
}

export interface AuthUserResponseDTO {
  id: string;
  email: string;
  role: string;
  status?: 'active' | 'suspended' | 'banned';
  name: string;
  phone_number?: string | null;
  address?: string | null;
  avatar_url?: string | null;
}

export interface LoginResultDTO {
  user: AuthUserResponseDTO;
  token: string;
}

export interface RegisterResultDTO {
  user: AuthUserResponseDTO;
}
