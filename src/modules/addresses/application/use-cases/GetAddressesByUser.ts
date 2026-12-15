import type { AddressRepository } from "../ports/AddressRepository.js";
import type { AddressDTO } from "../dto/AddressDTO.js";
import type { UserId } from "../../domain/entities/Address.js";


export const getAddressesByUser =
  (addressRepository: AddressRepository) =>
  async (userId: UserId): Promise<AddressDTO[]> => {
    const addresses = await addressRepository.findByUserId(userId);

    return addresses.map((address) => ({
      id: address.id,
      userId: address.userId,
      label: address.label,
      recipientName: address.recipientName,
      phone: address.phone,
      houseBuilding: address.houseBuilding,
      street: address.street,
      landmark: address.landmark,
      locality: address.locality,
      village: address.village,
      city: address.city,
      district: address.district,
      state: address.state,
      postalCode: address.postalCode,
      country: address.country,
      latitude: address.latitude,
      longitude: address.longitude,
      isDefault: address.isDefault,
      createdAt: address.createdAt,
      updatedAt: address.updatedAt,
    }));
  };

