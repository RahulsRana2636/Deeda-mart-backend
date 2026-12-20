import type { SupabaseClient } from '@supabase/supabase-js';
import { ForbiddenError, NotFoundError } from '../../../../shared/errors/DomainErrors.js';
import type {
  SupportReferenceValidatorPort,
  ValidatedSupportReferences,
} from '../../application/ports/SupportReferenceValidatorPort.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const createSupabaseSupportReferenceValidator = (
  supabase: SupabaseClient,
): SupportReferenceValidatorPort => ({
  async validateReferences(input): Promise<ValidatedSupportReferences> {
    const result: ValidatedSupportReferences = {
      orderId: null,
      paymentId: null,
      returnId: null,
      disputeId: null,
    };

    if (input.orderId) {
      const rawOrder = input.orderId.trim().replace(/^#/, '');
      const query = UUID_REGEX.test(rawOrder)
        ? supabase.from('orders').select('id, user_id').eq('id', rawOrder).maybeSingle()
        : supabase
            .from('orders')
            .select('id, user_id')
            .ilike('order_number', rawOrder)
            .maybeSingle();

      const { data, error } = await query;

      if (error || !data) throw new NotFoundError('Referenced order not found');
      if (input.userId && data.user_id && data.user_id !== input.userId) {
        throw new ForbiddenError('Referenced order does not belong to your account');
      }
      result.orderId = data.id;
    }

    if (input.paymentId) {
      const { data, error } = await supabase
        .from('payments')
        .select('id, user_id')
        .eq('id', input.paymentId)
        .maybeSingle();

      if (error || !data) throw new NotFoundError('Referenced payment not found');
      if (input.userId && data.user_id && data.user_id !== input.userId) {
        throw new ForbiddenError('Referenced payment does not belong to your account');
      }
      result.paymentId = data.id;
    }

    if (input.returnId) {
      const { data, error } = await supabase
        .from('return_requests')
        .select('id, user_id')
        .eq('id', input.returnId)
        .maybeSingle();

      if (error || !data) throw new NotFoundError('Referenced return/refund request not found');
      if (input.userId && data.user_id && data.user_id !== input.userId) {
        throw new ForbiddenError('Referenced return/refund request does not belong to your account');
      }
      result.returnId = data.id;
    }

    if (input.disputeId) {
      const { data, error } = await supabase
        .from('disputes')
        .select('id, customer_id')
        .eq('id', input.disputeId)
        .maybeSingle();

      if (error || !data) throw new NotFoundError('Referenced dispute not found');
      if (input.userId && data.customer_id && data.customer_id !== input.userId) {
        throw new ForbiddenError('Referenced dispute does not belong to your account');
      }
      result.disputeId = data.id;
    }

    return result;
  },
});
