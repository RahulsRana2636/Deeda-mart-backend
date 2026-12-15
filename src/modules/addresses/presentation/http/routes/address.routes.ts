import { Router } from "express";
import { verifyToken } from "../../../../auth/presentation/http/middleware/authMiddleware.js";
import {
  validateCreateAddress,
  validateUpdateAddress,
} from "../middlewares/addressValidation.js";
import type { AddressController } from "../controllers/AddressController.js";

export const createAddressRouter = (addressController: AddressController): Router => {
  const router = Router();

  router.post(
    "/",
    verifyToken,
    validateCreateAddress,
    addressController.create,
  );

  router.get(
    "/",
    verifyToken,
    addressController.getAll,
  );

  router.put(
    "/:id",
    verifyToken,
    validateUpdateAddress,
    addressController.update,
  );

  router.patch(
    "/:id/default",
    verifyToken,
    addressController.setDefault,
  );

  router.delete(
    "/:id",
    verifyToken,
    addressController.delete,
  );

  return router;
};
