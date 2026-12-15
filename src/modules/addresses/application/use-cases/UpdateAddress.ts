import type { AddressRepository } from "../ports/AddressRepository.js";
import type { UpdateAddressDTO } from "../dto/UpdateAddressDTO.js";
import type { AddressDTO } from "../dto/AddressDTO.js";
import type { UserId } from "../../domain/entities/Address.js";

export const updateAddress =
  (addressRepository: AddressRepository) =>
  async (
    userId: UserId,
    addressId: string,
    input: UpdateAddressDTO,
  ): Promise<AddressDTO> => {
    const address = await addressRepository.update(userId, addressId, input);

    return {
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
    };
  };

export type UpdateAddressUseCase = ReturnType<typeof updateAddress>;
