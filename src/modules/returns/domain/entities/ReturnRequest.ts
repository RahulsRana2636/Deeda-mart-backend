export type ReturnResolutionType = 'refund' | 'replacement' | 'exchange';

export type ReturnReasonCode =
  | 'damaged_item'
  | 'defective_product'
  | 'wrong_item_delivered'
  | 'missing_parts_or_accessories'
  | 'size_or_fit_issue'
  | 'quality_not_as_expected'
  | 'no_longer_needed'
  | 'expired_or_spoiled'
  | 'other';

export type ReturnStatus =
  | 'requested'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'cancelled_by_customer'
  | 'pickup_scheduled'
  | 'in_transit'
  | 'received_by_seller'
  | 'inspected'
  | 'refund_initiated'
  | 'replacement_dispatched'
  | 'completed'
  | 'disputed'
  | 'overridden_approved';

export type ReturnInspectionCondition =
  | 'resellable'
  | 'damaged'
  | 'defective'
  | 'wrong_item'
  | 'missing_parts'
  | 'unopened';

export const RETURN_REASON_CODES: readonly ReturnReasonCode[] = [
  'damaged_item',
  'defective_product',
  'wrong_item_delivered',
  'missing_parts_or_accessories',
  'size_or_fit_issue',
  'quality_not_as_expected',
  'no_longer_needed',
  'expired_or_spoiled',
  'other',
] as const;

export const RETURN_INSPECTION_CONDITIONS: readonly ReturnInspectionCondition[] = [
  'resellable',
  'damaged',
  'defective',
  'wrong_item',
  'missing_parts',
  'unopened',
] as const;

export const RETURN_TERMINAL_STATUSES: readonly ReturnStatus[] = [
  'cancelled_by_customer',
  'completed',
];

export const RESTOCKABLE_INSPECTION_CONDITIONS: readonly ReturnInspectionCondition[] = [
  'resellable',
  'unopened',
  'wrong_item',
];

export function isRestockableByPolicy(
  condition: ReturnInspectionCondition,
  productRestockOnReturn: boolean = true,
): boolean {
  return productRestockOnReturn && RESTOCKABLE_INSPECTION_CONDITIONS.includes(condition);
}

export function canTransitionReturnStatus(
  current: ReturnStatus,
  next: ReturnStatus,
  actorRole: string,
): boolean {
  if (current === next) return false;
  if (RETURN_TERMINAL_STATUSES.includes(current)) return false;

  if (next === 'cancelled_by_customer') {
    return current === 'requested' || current === 'under_review';
  }

  if (next === 'overridden_approved') {
    return (
      actorRole === 'admin' &&
      ['rejected', 'disputed', 'requested', 'under_review'].includes(current)
    );
  }

  const allowed: Record<ReturnStatus, ReturnStatus[]> = {
    requested: ['under_review', 'approved', 'rejected', 'cancelled_by_customer'],
    under_review: ['approved', 'rejected', 'cancelled_by_customer'],
    approved: ['pickup_scheduled', 'in_transit', 'received_by_seller', 'inspected', 'refund_initiated', 'replacement_dispatched'],
    overridden_approved: ['pickup_scheduled', 'in_transit', 'received_by_seller', 'inspected', 'refund_initiated', 'replacement_dispatched'],
    rejected: ['disputed'],
    disputed: ['overridden_approved'],
    pickup_scheduled: ['in_transit', 'received_by_seller', 'inspected'],
    in_transit: ['received_by_seller', 'inspected'],
    received_by_seller: ['inspected'],
    inspected: ['refund_initiated', 'replacement_dispatched', 'completed'],
    refund_initiated: ['completed'],
    replacement_dispatched: ['completed'],
    cancelled_by_customer: [],
    completed: [],
  };

  return (allowed[current] || []).includes(next);
}
