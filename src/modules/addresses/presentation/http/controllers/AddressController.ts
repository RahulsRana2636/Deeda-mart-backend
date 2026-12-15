import type { Request, Response, NextFunction } from "express";

import type { CreateAddressDTO } from "../../../application/dto/CreateAddressDTO.js";
import type { UpdateAddressDTO } from "../../../application/dto/UpdateAddressDTO.js";
import type { UserId } from "../../../domain/entities/Address.js";
import { createAddress } from "../../../application/use-cases/CreateAddress.js";
import type { AddressDTO } from "../../../application/dto/AddressDTO.js";
import { getAddressesByUser } from "../../../application/use-cases/GetAddressesByUser.js";
import type { SetDefaultAddressUseCase } from "../../../application/use-cases/SetDefaultAddress.js";
import type { UpdateAddressUseCase } from "../../../application/use-cases/UpdateAddress.js";
import type { DeleteAddressUseCase } from "../../../application/use-cases/DeleteAddress.js";

type CreateAddressUseCase = ReturnType<typeof createAddress>;
type GetAddressesByUserUseCase = ReturnType<typeof getAddressesByUser>;

type AuthenticatedRequest = Request & {
  user?: {
    id: UserId;
  };
};

export const createAddressController = (
  createAddressUseCase: CreateAddressUseCase,
  getAddressesByUserUseCase: GetAddressesByUserUseCase,
  setDefaultAddressUseCase: SetDefaultAddressUseCase,
  updateAddressUseCase: UpdateAddressUseCase,
  deleteAddressUseCase: DeleteAddressUseCase,
) => ({
  create: async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
        return;
      }

      const input = req.body as CreateAddressDTO;

      const address = await createAddressUseCase(userId, input);

      res.status(201).json({
        success: true,
        message: "Address created successfully.",
        data: address,
      });
    } catch (error) {
      next(error);
    }
  },

  getAll: async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
        return;
      }

      const addresses: AddressDTO[] =
        await getAddressesByUserUseCase(userId);

      res.status(200).json({
        success: true,
        message: "Addresses fetched successfully.",
        data: addresses,
      });
    } catch (error) {
      next(error);
    }
  },

  setDefault: async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const addressId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
        return;
      }

      if (!addressId) {
        res.status(400).json({
          success: false,
          message: "Address ID is required.",
        });
        return;
      }

      const address = await setDefaultAddressUseCase(
        userId,
        addressId,
      );

      res.status(200).json({
        success: true,
        message: "Default address updated successfully.",
        data: address,
      });
    } catch (error) {
      next(error);
    }
  },

  update: async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const addressId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
        return;
      }

      if (!addressId) {
        res.status(400).json({
          success: false,
          message: "Address ID is required.",
        });
        return;
      }

      const input = req.body as UpdateAddressDTO;
      const address = await updateAddressUseCase(userId, addressId, input);

      res.status(200).json({
        success: true,
        message: "Address updated successfully.",
        data: address,
      });
    } catch (error) {
      next(error);
    }
  },

  delete: async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id;
      const addressId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
        return;
      }

      if (!addressId) {
        res.status(400).json({
          success: false,
          message: "Address ID is required.",
        });
        return;
      }

      await deleteAddressUseCase(userId, addressId);

      res.status(200).json({
        success: true,
        message: "Address deleted successfully.",
      });
    } catch (error) {
      next(error);
    }
  },
});

export type AddressController = ReturnType<typeof createAddressController>;
