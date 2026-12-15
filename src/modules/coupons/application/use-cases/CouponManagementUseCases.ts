import type { CouponRepository } from '../ports/CouponRepository.js';
import type {
  CouponDetailsDTO,
  CreateCouponInputDTO,
  ListCouponsQueryDTO,
  PaginatedCouponsDTO,
  UpdateCouponInputDTO,
} from '../dto/CouponDTO.js';
import {
  isValidCouponCode,
  normalizeCouponCode,
  type Coupon,
  type CouponCreatorRole,
} from '../../domain/entities/Coupon.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

function assertActor(actorId?: string, actorRole?: string): CouponCreatorRole {
  if (!actorId || !actorId.trim()) {
    throw new UnauthorizedError('Authentication required');
  }
  if (actorRole !== 'admin' && actorRole !== 'shopkeeper') {
    throw new ForbiddenError('Only admins or shopkeepers can manage coupons');
  }
  return actorRole;
}

function validateDiscountAndBounds(params: {
  discountType: 'fixed' | 'percentage';
  discountValue: number;
  minOrderValue: number;
  maxDiscountAmount: number | null;
  startsAt: string;
  expiresAt: string | null;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
}): void {
  if (!Number.isFinite(params.discountValue) || params.discountValue <= 0) {
    throw new ValidationError('discountValue must be greater than 0');
  }

  if (params.discountType === 'percentage' && params.discountValue > 100) {
    throw new ValidationError('Percentage discountValue cannot exceed 100');
  }

  if (!Number.isFinite(params.minOrderValue) || params.minOrderValue < 0) {
    throw new ValidationError('minOrderValue cannot be negative');
  }

  if (
    params.maxDiscountAmount !== null &&
    (!Number.isFinite(params.maxDiscountAmount) || params.maxDiscountAmount <= 0)
  ) {
    throw new ValidationError('maxDiscountAmount must be greater than 0 when provided');
  }

  const startMs = Date.parse(params.startsAt);
  if (Number.isNaN(startMs)) {
    throw new ValidationError('startsAt must be a valid ISO timestamp');
  }

  if (params.expiresAt !== null) {
    const expMs = Date.parse(params.expiresAt);
    if (Number.isNaN(expMs)) {
      throw new ValidationError('expiresAt must be a valid ISO timestamp');
    }
    if (expMs <= startMs) {
      throw new ValidationError('expiresAt must be later than startsAt');
    }
  }

  if (
    params.usageLimitTotal !== null &&
    (!Number.isInteger(params.usageLimitTotal) || params.usageLimitTotal <= 0)
  ) {
    throw new ValidationError('usageLimitTotal must be a positive integer');
  }

  if (
    params.usageLimitPerUser !== null &&
    (!Number.isInteger(params.usageLimitPerUser) || params.usageLimitPerUser <= 0)
  ) {
    throw new ValidationError('usageLimitPerUser must be a positive integer');
  }
}

async function resolveAllowedUsers(
  couponRepository: CouponRepository,
  isUserSpecific: boolean,
  userIds?: string[],
  emails?: string[],
): Promise<string[]> {
  if (!isUserSpecific) return [];

  const cleanedIds = Array.from(new Set((userIds || []).map((id) => id.trim()).filter(Boolean)));
  const cleanedEmails = Array.from(
    new Set((emails || []).map((e) => e.trim().toLowerCase()).filter(Boolean)),
  );

  if (cleanedIds.length === 0 && cleanedEmails.length === 0) {
    throw new ValidationError(
      'User-specific coupons require at least one target user ID or email',
    );
  }

  const resolved = await couponRepository.resolveUserIdsByIdentifiers({
    userIds: cleanedIds,
    emails: cleanedEmails,
  });

  if (resolved.length === 0) {
    throw new ValidationError('No matching users were found for the specified allowlist');
  }

  const resolvedEmails = new Set(resolved.map((u) => u.email.toLowerCase()));
  const missingEmails = cleanedEmails.filter((e) => !resolvedEmails.has(e));
  if (missingEmails.length > 0) {
    throw new ValidationError(
      `Some user emails were not found: ${missingEmails.join(', ')}`,
    );
  }

  const resolvedIds = new Set(resolved.map((u) => u.userId));
  const missingIds = cleanedIds.filter((id) => !resolvedIds.has(id));
  if (missingIds.length > 0) {
    throw new ValidationError(
      `Some user IDs were not found: ${missingIds.join(', ')}`,
    );
  }

  return Array.from(resolvedIds);
}

async function assertCouponOwnership(
  couponRepository: CouponRepository,
  coupon: Coupon,
  actorId: string,
  actorRole: CouponCreatorRole,
): Promise<void> {
  if (actorRole === 'admin') return;

  if (coupon.scope !== 'shop' || !coupon.shopId) {
    throw new ForbiddenError('Shopkeepers cannot modify platform-wide coupons');
  }

  const ownedShopIds = await couponRepository.getOwnedShopIds(actorId);
  if (!ownedShopIds.includes(coupon.shopId)) {
    throw new ForbiddenError('You can only manage coupons belonging to your own shops');
  }
}

export const createCreateCoupon = (couponRepository: CouponRepository) => {
  return async (input: CreateCouponInputDTO): Promise<Coupon> => {
    const role = assertActor(input.actorId, input.actorRole);

    const normalizedCode = normalizeCouponCode(input.code);
    if (!isValidCouponCode(normalizedCode)) {
      throw new ValidationError(
        'Coupon code must be 3-32 characters using A-Z, 0-9, underscore, or hyphen',
      );
    }

    const title = (input.title || '').trim();
    if (title.length < 2) {
      throw new ValidationError('Coupon title must be at least 2 characters');
    }

    const scope = input.scope;
    if (scope !== 'platform' && scope !== 'shop') {
      throw new ValidationError("scope must be 'platform' or 'shop'");
    }

    if (role === 'shopkeeper' && scope !== 'shop') {
      throw new ForbiddenError('Shopkeepers can only create shop-specific coupons');
    }

    let resolvedShopId: string | null = null;
    if (scope === 'shop') {
      const requestedShopId = input.shopId?.trim();
      if (!requestedShopId) {
        throw new ValidationError('shopId is required for shop-specific coupons');
      }
      const shop = await couponRepository.getShopById(requestedShopId);
      if (!shop) {
        throw new NotFoundError('Target shop not found');
      }
      if (role === 'shopkeeper' && shop.ownerId !== input.actorId) {
        throw new ForbiddenError('You can only create coupons for shops you own');
      }
      resolvedShopId = shop.id;
    }

    const existing = await couponRepository.findByCode(normalizedCode);
    if (existing) {
      throw new ConflictError(`Coupon code "${normalizedCode}" already exists`);
    }

    const discountType = input.discountType;
    if (discountType !== 'fixed' && discountType !== 'percentage') {
      throw new ValidationError("discountType must be 'fixed' or 'percentage'");
    }

    const minOrderValue = Math.round(Number(input.minOrderValue ?? 0));
    const maxDiscountAmount =
      discountType === 'percentage' &&
      input.maxDiscountAmount !== undefined &&
      input.maxDiscountAmount !== null
        ? Math.round(Number(input.maxDiscountAmount))
        : null;

    const startsAt = input.startsAt?.trim() || new Date().toISOString();
    const expiresAt = input.expiresAt?.trim() || null;
    const usageLimitTotal =
      input.usageLimitTotal !== undefined && input.usageLimitTotal !== null
        ? Number(input.usageLimitTotal)
        : null;
    const usageLimitPerUser =
      input.usageLimitPerUser !== undefined && input.usageLimitPerUser !== null
        ? Number(input.usageLimitPerUser)
        : null;

    validateDiscountAndBounds({
      discountType,
      discountValue: Number(input.discountValue),
      minOrderValue,
      maxDiscountAmount,
      startsAt,
      expiresAt,
      usageLimitTotal,
      usageLimitPerUser,
    });

    const isUserSpecific = Boolean(input.isUserSpecific);
    const allowedUserIds = await resolveAllowedUsers(
      couponRepository,
      isUserSpecific,
      input.allowedUserIds,
      input.allowedUserEmails,
    );

    return couponRepository.create({
      code: normalizedCode,
      title,
      description: input.description?.trim() || null,
      scope,
      shopId: resolvedShopId,
      fundedBy: scope === 'platform' ? 'platform' : 'seller',
      discountType,
      discountValue: Number(input.discountValue),
      minOrderValue,
      maxDiscountAmount,
      startsAt,
      expiresAt,
      usageLimitTotal,
      usageLimitPerUser,
      firstOrderOnly: Boolean(input.firstOrderOnly),
      isUserSpecific,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
      isPublic: input.isPublic !== undefined ? Boolean(input.isPublic) : true,
      createdBy: input.actorId,
      createdByRole: role,
      allowedUserIds,
    });
  };
};

export const createUpdateCoupon = (couponRepository: CouponRepository) => {
  return async (input: UpdateCouponInputDTO): Promise<Coupon> => {
    const role = assertActor(input.actorId, input.actorRole);

    const existing = await couponRepository.findById(input.couponId);
    if (!existing) {
      throw new NotFoundError('Coupon not found');
    }

    await assertCouponOwnership(couponRepository, existing, input.actorId, role);

    const nextDiscountType = input.discountType ?? existing.discountType;
    if (nextDiscountType !== 'fixed' && nextDiscountType !== 'percentage') {
      throw new ValidationError("discountType must be 'fixed' or 'percentage'");
    }

    const nextDiscountValue =
      input.discountValue !== undefined ? Number(input.discountValue) : existing.discountValue;
    const nextMinOrderValue =
      input.minOrderValue !== undefined
        ? Math.round(Number(input.minOrderValue))
        : existing.minOrderValue;
    const nextMaxDiscountAmount =
      nextDiscountType === 'fixed'
        ? null
        : input.maxDiscountAmount !== undefined
          ? input.maxDiscountAmount === null
            ? null
            : Math.round(Number(input.maxDiscountAmount))
          : existing.maxDiscountAmount;
    const nextStartsAt = input.startsAt !== undefined ? input.startsAt.trim() : existing.startsAt;
    const nextExpiresAt =
      input.expiresAt !== undefined
        ? input.expiresAt === null || input.expiresAt.trim() === ''
          ? null
          : input.expiresAt.trim()
        : existing.expiresAt;
    const nextUsageLimitTotal =
      input.usageLimitTotal !== undefined ? input.usageLimitTotal : existing.usageLimitTotal;
    const nextUsageLimitPerUser =
      input.usageLimitPerUser !== undefined ? input.usageLimitPerUser : existing.usageLimitPerUser;

    validateDiscountAndBounds({
      discountType: nextDiscountType,
      discountValue: nextDiscountValue,
      minOrderValue: nextMinOrderValue,
      maxDiscountAmount: nextMaxDiscountAmount,
      startsAt: nextStartsAt,
      expiresAt: nextExpiresAt,
      usageLimitTotal: nextUsageLimitTotal,
      usageLimitPerUser: nextUsageLimitPerUser,
    });

    const nextTitle = input.title !== undefined ? input.title.trim() : undefined;
    if (nextTitle !== undefined && nextTitle.length < 2) {
      throw new ValidationError('Coupon title must be at least 2 characters');
    }

    const nextIsUserSpecific =
      input.isUserSpecific !== undefined ? Boolean(input.isUserSpecific) : existing.isUserSpecific;

    let allowedUserIds: string[] | undefined = undefined;
    if (
      nextIsUserSpecific &&
      (input.allowedUserIds !== undefined ||
        input.allowedUserEmails !== undefined ||
        (!existing.isUserSpecific && nextIsUserSpecific))
    ) {
      allowedUserIds = await resolveAllowedUsers(
        couponRepository,
        true,
        input.allowedUserIds ?? existing.allowedUsers?.map((u) => u.userId),
        input.allowedUserEmails,
      );
    } else if (!nextIsUserSpecific && existing.isUserSpecific) {
      allowedUserIds = [];
    }

    return couponRepository.update(existing.id, {
      ...(nextTitle !== undefined ? { title: nextTitle } : {}),
      ...(input.description !== undefined
        ? { description: input.description?.trim() || null }
        : {}),
      discountType: nextDiscountType,
      discountValue: nextDiscountValue,
      minOrderValue: nextMinOrderValue,
      maxDiscountAmount: nextMaxDiscountAmount,
      startsAt: nextStartsAt,
      expiresAt: nextExpiresAt,
      usageLimitTotal: nextUsageLimitTotal,
      usageLimitPerUser: nextUsageLimitPerUser,
      ...(input.firstOrderOnly !== undefined
        ? { firstOrderOnly: Boolean(input.firstOrderOnly) }
        : {}),
      ...(input.isUserSpecific !== undefined
        ? { isUserSpecific: Boolean(input.isUserSpecific) }
        : {}),
      ...(input.isActive !== undefined ? { isActive: Boolean(input.isActive) } : {}),
      ...(input.isPublic !== undefined ? { isPublic: Boolean(input.isPublic) } : {}),
      ...(allowedUserIds !== undefined ? { allowedUserIds } : {}),
    });
  };
};

export const createToggleCouponStatus = (couponRepository: CouponRepository) => {
  return async (input: {
    couponId: string;
    isActive: boolean;
    actorId: string;
    actorRole: CouponCreatorRole;
  }): Promise<Coupon> => {
    const role = assertActor(input.actorId, input.actorRole);
    const existing = await couponRepository.findById(input.couponId);
    if (!existing) {
      throw new NotFoundError('Coupon not found');
    }

    await assertCouponOwnership(couponRepository, existing, input.actorId, role);
    return couponRepository.update(existing.id, { isActive: Boolean(input.isActive) });
  };
};

export const createDeleteCoupon = (couponRepository: CouponRepository) => {
  return async (input: {
    couponId: string;
    actorId: string;
    actorRole: CouponCreatorRole;
  }): Promise<void> => {
    const role = assertActor(input.actorId, input.actorRole);
    const existing = await couponRepository.findById(input.couponId);
    if (!existing) {
      throw new NotFoundError('Coupon not found');
    }

    await assertCouponOwnership(couponRepository, existing, input.actorId, role);

    const { redemptions } = await couponRepository.listRedemptionsByCouponId(existing.id, 1);
    if (existing.usageCount > 0 || redemptions.length > 0) {
      throw new ValidationError(
        'Coupons with existing order redemptions cannot be deleted. Please deactivate it instead.',
      );
    }

    await couponRepository.delete(existing.id);
  };
};

export const createListCoupons = (couponRepository: CouponRepository) => {
  return async (query: ListCouponsQueryDTO): Promise<PaginatedCouponsDTO> => {
    const role = assertActor(query.actorId, query.actorRole);

    let restrictedShopIds: string[] | undefined;
    if (role === 'shopkeeper') {
      restrictedShopIds = await couponRepository.getOwnedShopIds(query.actorId);
      if (restrictedShopIds.length === 0) {
        return {
          coupons: [],
          total: 0,
          page: Math.max(1, query.page ?? 1),
          limit: Math.min(100, Math.max(1, query.limit ?? 20)),
          totalPages: 1,
          summary: {
            totalCoupons: 0,
            activeCoupons: 0,
            totalRedemptions: 0,
            expiredCoupons: 0,
          },
        };
      }
      if (query.shopId && !restrictedShopIds.includes(query.shopId)) {
        throw new ForbiddenError('You do not have access to coupons for that shop');
      }
    }

    return couponRepository.list({
      shopIds: restrictedShopIds,
      scope: role === 'shopkeeper' ? 'shop' : query.scope ?? 'all',
      shopId: query.shopId,
      status: query.status ?? 'all',
      search: query.search?.trim() || undefined,
      page: Math.max(1, Number(query.page || 1)),
      limit: Math.min(100, Math.max(1, Number(query.limit || 20))),
    });
  };
};

export const createGetCouponById = (couponRepository: CouponRepository) => {
  return async (input: {
    couponId: string;
    actorId: string;
    actorRole: CouponCreatorRole;
  }): Promise<CouponDetailsDTO> => {
    const role = assertActor(input.actorId, input.actorRole);
    const coupon = await couponRepository.findById(input.couponId);
    if (!coupon) {
      throw new NotFoundError('Coupon not found');
    }

    await assertCouponOwnership(couponRepository, coupon, input.actorId, role);

    const { redemptions, totalDiscountGiven } =
      await couponRepository.listRedemptionsByCouponId(coupon.id, 50);

    return {
      coupon,
      recentRedemptions: redemptions,
      totalDiscountGiven,
    };
  };
};
