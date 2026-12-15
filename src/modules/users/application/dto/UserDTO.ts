export interface UserResponseDTO {
  id: string;
  email: string;
  role: string;
  name: string;
  phoneNumber?: string;
  address?: string;
  avatarUrl?: string;
}

export interface MergedUserViewDTO {
  id: string;
  email: string;
  role: string;
  name: string | null;
  phone_number: string | null;
  address: string | null;
  avatar_url: string | null;
}
