import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from './DomainErrors.js';

/**
 * Translates PostgreSQL SECURITY DEFINER RPC exception messages (PREFIX: details)
 * into semantic HTTP domain errors without leaking internal database details.
 */
export function mapPostgresRpcError(error: { message?: string } | null | undefined, fallbackPrefix = 'Operation failed'): never {
  const msg = error?.message || 'Unknown database error';
  const cleanMsg = msg.replace(/^[A-Z0-9_]+:\s*/, '');

  if (
    msg.includes('FORBIDDEN:')
  ) {
    throw new ForbiddenError(cleanMsg);
  }

  if (
    msg.includes('NOT_FOUND:') ||
    msg.includes('ORDER_NOT_FOUND:') ||
    msg.includes('SELLER_ORDER_NOT_FOUND:') ||
    msg.includes('ORDER_ITEM_NOT_FOUND:') ||
    msg.includes('RETURN_NOT_FOUND:') ||
    msg.includes('DISPUTE_NOT_FOUND:') ||
    msg.includes('REFUND_NOT_FOUND:') ||
    msg.includes('PRODUCT_NOT_FOUND:') ||
    msg.includes('SHOP_NOT_FOUND:') ||
    msg.includes('PAYOUT_ACCOUNT_NOT_FOUND:') ||
    msg.includes('SETTLEMENT_NOT_FOUND:')
  ) {
    throw new NotFoundError(cleanMsg);
  }

  if (
    msg.includes('DUPLICATE_REFUND:') ||
    msg.includes('IDEMPOTENCY_CONFLICT:') ||
    msg.includes('ORDER_ALREADY_CANCELLED:') ||
    msg.includes('INVALID_RETURN_TRANSITION:') ||
    msg.includes('INVALID_STATUS_TRANSITION:') ||
    msg.includes('INVALID_SETTLEMENT_TRANSITION:') ||
    msg.includes('INSUFFICIENT_STOCK:')
  ) {
    throw new ConflictError(cleanMsg);
  }

  if (
    msg.includes('RETURN_WINDOW_EXPIRED:') ||
    msg.includes('PRODUCT_NOT_RETURNABLE:') ||
    msg.includes('RETURN_NOT_ELIGIBLE:') ||
    msg.includes('RETURN_ITEMS_REQUIRED:') ||
    msg.includes('INVALID_RETURN_QUANTITY:') ||
    msg.includes('REJECTION_REASON_REQUIRED:') ||
    msg.includes('OVERRIDE_REASON_REQUIRED:') ||
    msg.includes('INSPECTION_CONDITION_REQUIRED:') ||
    msg.includes('INVALID_DECISION:') ||
    msg.includes('INVALID_RESOLUTION_TYPE:') ||
    msg.includes('INVALID_RETURN_ACTION:') ||
    msg.includes('REFUND_LIMIT_EXCEEDED:') ||
    msg.includes('PAYMENT_NOT_REFUNDABLE:') ||
    msg.includes('INVALID_REFUND_QUANTITY:') ||
    msg.includes('INVALID_REFUND_AMOUNT:') ||
    msg.includes('CANNOT_CANCEL_SHIPPED:') ||
    msg.includes('CANNOT_CANCEL_IN_TRANSIT:') ||
    msg.includes('CANNOT_CANCEL_FULFILLED:') ||
    msg.includes('RESOLUTION_NOTES_REQUIRED:') ||
    msg.includes('INVALID_DISPUTE_OUTCOME:') ||
    msg.includes('INVALID_SETTLEMENT_AMOUNT:') ||
    msg.includes('INSUFFICIENT_AVAILABLE_BALANCE:') ||
    msg.includes('BELOW_MIN_SETTLEMENT:') ||
    msg.includes('PAYOUT_ACCOUNT_INACTIVE:') ||
    msg.includes('INVALID_COMMISSION_RATE:') ||
    msg.includes('REASON_REQUIRED:') ||
    msg.includes('PAYOUT_REFERENCE_REQUIRED:')
  ) {
    throw new ValidationError(cleanMsg);
  }

  throw new DomainError(`${fallbackPrefix}: ${msg}`);
}
