import { z } from 'zod';

export const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .max(128, 'Password must not exceed 128 characters')
  .regex(/[A-Z]/, 'Password must include at least one uppercase letter')
  .regex(/[a-z]/, 'Password must include at least one lowercase letter')
  .regex(/[0-9]/, 'Password must include at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must include at least one special character');

export const registerBodySchema = z.object({
  email: z.string().trim().email('Please provide a valid email address').toLowerCase(),
  password: strongPasswordSchema,
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  role: z.enum(['user', 'shopkeeper', 'wholesaler']).optional().default('user'),
  phone_number: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  avatar_url: z.string().trim().max(2048).optional().nullable(),
  referralCode: z.string().trim().max(32).optional(),
});

export const loginBodySchema = z.object({
  email: z.string().trim().email('Please provide a valid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required').max(128),
});

export const forgotPasswordBodySchema = z.object({
  email: z.string().trim().email('Please provide a valid email address').toLowerCase(),
});

export const resetPasswordBodySchema = z.object({
  token: z.string().trim().min(20, 'Invalid reset token').max(256),
  password: strongPasswordSchema,
});

export const verifyEmailConfirmBodySchema = z.object({
  token: z.string().trim().min(20, 'Invalid verification token').max(256),
});

export const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(128),
  newPassword: strongPasswordSchema,
});

export const deactivateAccountBodySchema = z.object({
  password: z.string().max(128).optional(),
  reason: z.string().trim().max(500).optional().nullable(),
  confirmText: z.literal('DEACTIVATE').optional(),
});

export const updateProfileBodySchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
  phone_number: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  avatar_url: z.string().trim().max(2048).optional().nullable(),
});
