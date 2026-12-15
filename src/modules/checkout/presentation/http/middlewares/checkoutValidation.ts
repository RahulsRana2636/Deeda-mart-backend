import type { Request, Response, NextFunction } from "express";

export const validateCheckoutPreview = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const rawAddressId = req.query?.addressId ?? req.body?.addressId;

  if (rawAddressId !== undefined && (typeof rawAddressId !== "string" || rawAddressId.trim().length === 0)) {
    res.status(400).json({
      success: false,
      message: "addressId, if provided, must be a non-empty string.",
    });
    return;
  }

  next();
};
