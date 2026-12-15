import type {
  Address,
  CreateAddressInput,
  UpdateAddressInput,
  UserId,
} from "../../domain/entities/Address.js";

export type AddressRepository = {
  create(
    userId: UserId,
    input: CreateAddressInput,
  ): Promise<Address>;

  findByUserId(userId: UserId): Promise<Address[]>;

  setDefault(
    userId: UserId,
    addressId: string,
  ): Promise<Address>;

  update(
    userId: UserId,
    addressId: string,
    input: UpdateAddressInput,
  ): Promise<Address>;

  delete(
    userId: UserId,
    addressId: string,
  ): Promise<void>;

  findById(
    addressId: string
  ): Promise<Address | null>;

  findByIdForUser(
    userId: UserId,
    addressId: string
  ): Promise<Address | null>;
};
