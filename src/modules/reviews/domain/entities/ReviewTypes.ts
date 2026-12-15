import { ForbiddenError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type ModerationStatus = 'published' | 'flagged' | 'hidden' | 'rejected';

export type ReviewTargetType = 'product' | 'shop';

export type ReviewReportReason =
  | 'spam'
  | 'abusive'
  | 'fake_review'
  | 'irrelevant'
  | 'inappropriate_image'
  | 'other';

export type ReviewReportStatus = 'pending' | 'reviewed_action_taken' | 'dismissed';

export type ProductReviewSortBy = 'newest' | 'highest_rating' | 'lowest_rating' | 'most_helpful';

export const MODERATION_STATUSES: readonly ModerationStatus[] = [
  'published',
  'flagged',
  'hidden',
  'rejected',
] as const;

export const PUBLIC_VISIBLE_MODERATION_STATUSES: readonly ModerationStatus[] = [
  'published',
  'flagged',
] as const;

export const REVIEW_REPORT_REASONS: readonly ReviewReportReason[] = [
  'spam',
  'abusive',
  'fake_review',
  'irrelevant',
  'inappropriate_image',
  'other',
] as const;

export const validateStarRating = (rating: unknown, label = 'Star rating'): number => {
  const num = Number(rating);
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    throw new ValidationError(`${label} must be an integer between 1 and 5.`);
  }
  return num;
};

export const validateReviewText = (
  text: unknown,
  label = 'Review text',
  minLen = 5,
  maxLen = 2000,
): string => {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (trimmed.length < minLen) {
    throw new ValidationError(`${label} must be at least ${minLen} characters.`);
  }
  if (trimmed.length > maxLen) {
    throw new ValidationError(`${label} cannot exceed ${maxLen} characters.`);
  }
  return trimmed;
};

export const validateOptionalReviewTitle = (title: unknown, maxLen = 120): string | null => {
  if (title === undefined || title === null) return null;
  const trimmed = String(title).trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) {
    throw new ValidationError(`Review title cannot exceed ${maxLen} characters.`);
  }
  return trimmed;
};

/**
 * Enforces Phase 10 RBAC policy:
 * - Shopkeepers are strictly forbidden from updating or deleting any review.
 * - Admins may moderate, update, or delete any review.
 * - Customers may only update or delete their own review.
 */
export const assertCanMutateReview = (params: {
  actorId: string;
  actorRole: string;
  reviewAuthorId: string;
  action: 'update' | 'delete';
}): void => {
  const normalizedRole = (params.actorRole || '').trim().toLowerCase();

  if (normalizedRole === 'shopkeeper') {
    throw new ForbiddenError(
      `Shopkeepers are not permitted to ${params.action} reviews. You may report a review for admin moderation instead.`,
    );
  }

  if (normalizedRole === 'admin') {
    return;
  }

  if (params.reviewAuthorId !== params.actorId) {
    throw new ForbiddenError(`You can only ${params.action} your own reviews.`);
  }
};
