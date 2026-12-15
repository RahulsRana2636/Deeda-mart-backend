import { Router, type RequestHandler } from "express";
import { verifyToken } from "../../../../auth/presentation/http/middleware/authMiddleware.js";
import type { CheckoutController } from "../controllers/CheckoutController.js";
import { validateCheckoutPreview } from "../middlewares/checkoutValidation.js";

export const createCheckoutRouter = (
  checkoutController: CheckoutController,
  authenticate: RequestHandler = verifyToken as unknown as RequestHandler,
): Router => {
  const router = Router();

  router.get(
    "/preview",
    authenticate,
    validateCheckoutPreview,
    checkoutController.preview,
  );

  router.post(
    "/preview",
    authenticate,
    validateCheckoutPreview,
    checkoutController.preview,
  );

  return router;
};
