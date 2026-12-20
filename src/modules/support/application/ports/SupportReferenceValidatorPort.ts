export interface ValidatedSupportReferences {
  orderId: string | null;
  paymentId: string | null;
  returnId: string | null;
  disputeId: string | null;
}

export interface SupportReferenceValidatorPort {
  validateReferences(input: {
    userId: string | null;
    orderId?: string | null;
    paymentId?: string | null;
    returnId?: string | null;
    disputeId?: string | null;
  }): Promise<ValidatedSupportReferences>;
}
