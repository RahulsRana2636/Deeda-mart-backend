import type { Request, Response, NextFunction } from "express";

import type { CheckoutPreviewRequestDTO } from "../../../application/dto/CheckoutDTO.js";
import { createPreviewCheckout } from "../../../application/use-cases/CreateCheckout.js";

type PreviewCheckoutUseCase = ReturnType<typeof createPreviewCheckout>;

type AuthenticatedRequest = Request & {
  user?: {
    id?: string;
    userId?: string;
  };
};

export const createCheckoutController = (
  previewCheckout: PreviewCheckoutUseCase,
) => ({
  preview: async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const userId = req.user?.id ?? req.user?.userId;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
        return;
      }

      const rawAddressId =
        (typeof req.query?.addressId === "string" ? req.query.addressId.trim() : undefined) ||
        (typeof req.body?.addressId === "string" ? req.body.addressId.trim() : undefined);

      const addressId =
        rawAddressId && rawAddressId !== "undefined" && rawAddressId !== "null"
          ? rawAddressId
          : undefined;


      const rawCouponCode =
        (typeof req.query?.couponCode === "string" ? req.query.couponCode.trim() : undefined) ||
        (typeof req.body?.couponCode === "string" ? req.body.couponCode.trim() : undefined);

      const couponCode =
        rawCouponCode && rawCouponCode !== "undefined" && rawCouponCode !== "null"
          ? rawCouponCode
          : undefined;

      const rawRedeem =
        req.query?.redeemLoyaltyPoints ?? req.body?.redeemLoyaltyPoints;
      const redeemLoyaltyPoints =
        rawRedeem === true || rawRedeem === "true" || rawRedeem === "1";

      const rawLoyaltyPts =
        req.query?.loyaltyPoints ?? req.body?.loyaltyPoints;
      const parsedPts =
        rawLoyaltyPts !== undefined && rawLoyaltyPts !== null && String(rawLoyaltyPts).trim() !== ""
          ? Number(rawLoyaltyPts)
          : undefined;
      const loyaltyPoints =
        parsedPts !== undefined && Number.isInteger(parsedPts) && parsedPts > 0
          ? parsedPts
          : undefined;

      const checkoutPreview = await previewCheckout(userId, {
        addressId,
        couponCode,
        redeemLoyaltyPoints,
        ...(loyaltyPoints !== undefined ? { loyaltyPoints } : {}),
      });
      res.status(200).json({
        success: true,
        message: "Checkout preview generated successfully.",
        data: checkoutPreview,
      });
    } catch (error) {
      next(error);
    }
  },
});

export type CheckoutController = ReturnType<typeof createCheckoutController>;