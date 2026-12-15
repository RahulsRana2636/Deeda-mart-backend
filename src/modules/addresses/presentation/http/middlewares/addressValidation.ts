
import type { Request, Response, NextFunction } from "express";

const requiredFields = [
  "recipientName",
  "phone",
  "houseBuilding",
  "city",
  "state",
  "postalCode",
] as const;

const optionalTextFields = [
  "label",
  "street",
  "landmark",
  "locality",
  "village",
  "district",
  "country",
] as const;

export const validateCreateAddress = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const body: unknown = req.body;

  if (
    body === null ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    res.status(400).json({
      success: false,
      message: "Request body must be a JSON object.",
    });
    return;
  }

  const input = body as Record<string, unknown>;

  for (const field of requiredFields) {
    const value = input[field];

    if (typeof value !== "string" || value.trim().length === 0) {
      res.status(400).json({
        success: false,
        message: `${field} is required and must be a non-empty string.`,
      });
      return;
    }
  }

  for (const field of optionalTextFields) {
    const value = input[field];

    if (
      value !== undefined &&
      value !== null &&
      typeof value !== "string"
    ) {
      res.status(400).json({
        success: false,
        message: `${field} must be a string or null.`,
      });
      return;
    }
  }

  const { latitude, longitude, isDefault } = input;

  if (
    latitude !== undefined &&
    latitude !== null &&
    (typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90)
  ) {
    res.status(400).json({
      success: false,
      message: "Latitude must be a number between -90 and 90.",
    });
    return;
  }

  if (
    longitude !== undefined &&
    longitude !== null &&
    (typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180)
  ) {
    res.status(400).json({
      success: false,
      message: "Longitude must be a number between -180 and 180.",
    });
    return;
  }

  if (
    (latitude == null) !== (longitude == null)
  ) {
    res.status(400).json({
      success: false,
      message: "Latitude and longitude must be provided together.",
    });
    return;
  }

  if (
    isDefault !== undefined &&
    typeof isDefault !== "boolean"
  ) {
    res.status(400).json({
      success: false,
      message: "isDefault must be a boolean.",
    });
    return;
  }

  next();
};

export const validateUpdateAddress = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const body: unknown = req.body;

  if (
    body === null ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    res.status(400).json({
      success: false,
      message: "Request body must be a JSON object.",
    });
    return;
  }

  const input = body as Record<string, unknown>;

  // Validate string fields if provided
  for (const field of requiredFields) {
    const value = input[field];
    if (value !== undefined) {
      if (typeof value !== "string" || value.trim().length === 0) {
        res.status(400).json({
          success: false,
          message: `${field} must be a non-empty string.`,
        });
        return;
      }
    }
  }

  for (const field of optionalTextFields) {
    const value = input[field];
    if (
      value !== undefined &&
      value !== null &&
      typeof value !== "string"
    ) {
      res.status(400).json({
        success: false,
        message: `${field} must be a string or null.`,
      });
      return;
    }
  }

  const { latitude, longitude } = input;

  if (
    latitude !== undefined &&
    latitude !== null &&
    (typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90)
  ) {
    res.status(400).json({
      success: false,
      message: "Latitude must be a number between -90 and 90.",
    });
    return;
  }

  if (
    longitude !== undefined &&
    longitude !== null &&
    (typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180)
  ) {
    res.status(400).json({
      success: false,
      message: "Longitude must be a number between -180 and 180.",
    });
    return;
  }

  next();
};
