import type { Address } from "../../domain/entities/Address.js";

export type AddressRow = {
  id: string;
  user_id: string;
  label: string;
  recipient_name: string;
  phone: string;
  house_building: string;
  street: string | null;
  landmark: string | null;
  locality: string | null;
  village: string | null;
  city: string;
  district: string | null;
  state: string;
  postal_code: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

export const toAddress = (row: AddressRow): Address => ({
  id: row.id,
  userId: row.user_id,
  label: row.label,
  recipientName: row.recipient_name,
  phone: row.phone,
  houseBuilding: row.house_building,
  street: row.street,
  landmark: row.landmark,
  locality: row.locality,
  village: row.village,
  city: row.city,
  district: row.district,
  state: row.state,
  postalCode: row.postal_code,
  country: row.country,
  latitude: row.latitude,
  longitude: row.longitude,
  isDefault: row.is_default,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
