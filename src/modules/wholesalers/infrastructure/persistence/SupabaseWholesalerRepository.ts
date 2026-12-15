import { SupabaseClient } from '@supabase/supabase-js';
import { WholesalerRepository, CreateWholesalerInput } from '../../application/ports/WholesalerRepository.js';
import { AppError } from '../../../../shared/errors/AppError.js';

export const createSupabaseWholesalerRepository = (supabase: SupabaseClient): WholesalerRepository => ({
  async create(data: CreateWholesalerInput): Promise<any> {
    const { data: created, error } = await supabase
      .from('wholesalers')
      .insert([data])
      .select()
      .single();

    if (error) throw new AppError(`Failed to create wholesale shop: ${error.message}`, 500);
    return created;
  },

  async findAll(): Promise<any[]> {
    const { data, error } = await supabase
      .from('wholesalers')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw new AppError(`Failed to fetch wholesale shops: ${error.message}`, 500);
    return data || [];
  },

  async count(): Promise<number> {
    const { count, error } = await supabase
      .from('wholesalers')
      .select('*', { count: 'exact', head: true });

    if (error) throw new AppError(`Failed to count wholesalers: ${error.message}`, 500);
    return count || 0;
  },
});
