export { createSupabaseAddressRepository } from "./infrastructure/persistence/SupabaseAddressRepository.js";

export { createAddressRouter } from "./presentation/http/routes/address.routes.js";

export type { AddressRepository } from "./application/ports/AddressRepository.js";

export type {
  Address,
  AddressId,
  UserId,
  CreateAddressInput,
  UpdateAddressInput,
} from "./domain/entities/Address.js";

export type { AddressDTO } from "./application/dto/AddressDTO.js";
export type { CreateAddressDTO } from "./application/dto/CreateAddressDTO.js";
export type { UpdateAddressDTO } from "./application/dto/UpdateAddressDTO.js";

export {
  setDefaultAddress,
  type SetDefaultAddressUseCase,
} from "./application/use-cases/SetDefaultAddress.js";

export { createAddress } from "./application/use-cases/CreateAddress.js";
export { getAddressesByUser } from "./application/use-cases/GetAddressesByUser.js";
export { updateAddress, type UpdateAddressUseCase } from "./application/use-cases/UpdateAddress.js";
export { deleteAddress, type DeleteAddressUseCase } from "./application/use-cases/DeleteAddress.js";

export {
  createAddressController,
  type AddressController,
} from "./presentation/http/controllers/AddressController.js";
