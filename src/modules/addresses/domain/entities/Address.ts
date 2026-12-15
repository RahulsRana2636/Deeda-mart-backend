export type AddressId = string;
export type UserId = string;

export type Address = {
  id: AddressId;
  userId: UserId;

  label: string;
  recipientName: string;
  phone: string;

  houseBuilding: string;
  street: string | null;
  landmark: string | null;
  locality: string | null;
  village: string | null;

  city: string;
  district: string | null;
  state: string;
  postalCode: string;
  country: string;

  latitude: number | null;
  longitude: number | null;

  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CreateAddressInput = {
  label?: string;
  recipientName: string;
  phone: string;

  houseBuilding: string;
  street?: string | null;
  landmark?: string | null;
  locality?: string | null;
  village?: string | null;

  city: string;
  district?: string | null;
  state: string;
  postalCode: string;
  country?: string;

  latitude?: number | null;
  longitude?: number | null;
  isDefault?: boolean;
};

export type UpdateAddressInput = Partial<CreateAddressInput>;