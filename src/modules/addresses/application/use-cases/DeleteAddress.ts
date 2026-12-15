import type { AddressRepository } from "../ports/AddressRepository.js";
import type { UserId } from "../../domain/entities/Address.js";

export const deleteAddress =
  (addressRepository: AddressRepository) =>
  async (userId: UserId, addressId: string): Promise<void> => {
    await addressRepository.delete(userId, addressId);
  };

export type DeleteAddressUseCase = ReturnType<typeof deleteAddress>;
