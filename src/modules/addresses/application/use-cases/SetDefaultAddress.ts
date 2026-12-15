
import type { Address } from "../../domain/entities/Address.js";
import type { AddressRepository } from "../ports/AddressRepository.js";

export type SetDefaultAddressUseCase = (
  userId: string,
  addressId: string,
) => Promise<Address>;

export const setDefaultAddress = (
  addressRepository: AddressRepository,
): SetDefaultAddressUseCase =>
  async (userId, addressId) => {
    if (!userId) {
      throw new Error("Authentication is required.");
    }

    if (!addressId) {
      throw new Error("Address ID is required.");
    }

    return addressRepository.setDefault(userId, addressId);
  };
