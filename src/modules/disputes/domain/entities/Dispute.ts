export type DisputeCategory =
  | 'return_rejected'
  | 'refund_not_received'
  | 'partial_refund_dispute'
  | 'damaged_or_defective'
  | 'item_not_received'
  | 'wrong_item_or_exchange'
  | 'seller_unresponsive'
  | 'other';

export type DisputeStatus =
  | 'open'
  | 'under_review'
  | 'awaiting_seller'
  | 'awaiting_customer'
  | 'escalated'
  | 'resolved_customer_favor'
  | 'resolved_seller_favor'
  | 'resolved_partial_refund'
  | 'resolved_replacement'
  | 'closed';

export type DisputePriority = 'normal' | 'high' | 'urgent';

export type DisputeOutcome =
  | 'resolved_customer_favor'
  | 'resolved_seller_favor'
  | 'resolved_partial_refund'
  | 'resolved_replacement'
  | 'closed';

export const DISPUTE_CATEGORIES: readonly DisputeCategory[] = [
  'return_rejected',
  'refund_not_received',
  'partial_refund_dispute',
  'damaged_or_defective',
  'item_not_received',
  'wrong_item_or_exchange',
  'seller_unresponsive',
  'other',
] as const;

export const DISPUTE_OUTCOMES: readonly DisputeOutcome[] = [
  'resolved_customer_favor',
  'resolved_seller_favor',
  'resolved_partial_refund',
  'resolved_replacement',
  'closed',
] as const;
