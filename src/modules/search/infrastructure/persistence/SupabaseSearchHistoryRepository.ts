import type { SupabaseClient } from '@supabase/supabase-js';
import type { SearchHistoryRepository } from '../../application/ports/SearchHistoryRepository.js';
import type {
  SearchAnalyticsSummary,
  SearchHistoryEntry,
} from '../../domain/entities/SearchTypes.js';
import { AppError } from '../../../../shared/errors/AppError.js';

const mapHistoryRow = (row: any): SearchHistoryEntry => ({
  id: row.id,
  userId: row.user_id,
  query: row.query,
  normalizedQuery: row.normalized_query,
  filtersSnapshot:
    row.filters_snapshot && typeof row.filters_snapshot === 'object'
      ? row.filters_snapshot
      : {},
  resultsCount: Number(row.results_count ?? 0),
  searchCount: Number(row.search_count ?? 1),
  lastSearchedAt: row.last_searched_at,
  createdAt: row.created_at,
});

export const createSupabaseSearchHistoryRepository = (
  supabase: SupabaseClient,
): SearchHistoryRepository => {
  const getUserHistory = async (
    userId: string,
    limit = 15,
  ): Promise<SearchHistoryEntry[]> => {
    const { data, error } = await supabase
      .from('search_history')
      .select('*')
      .eq('user_id', userId)
      .order('last_searched_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw new AppError(`Failed to fetch search history: ${error.message}`, 500);
    }

    return (data || []).map(mapHistoryRow);
  };

  return {
    getUserHistory,

    async recordSearch(params): Promise<{ eventId: string | null }> {
      const { data, error } = await supabase.rpc('record_search_query_atomic', {
        p_user_id: params.userId || null,
        p_session_id: params.sessionId || null,
        p_query: params.query || '',
        p_filters: params.filters || {},
        p_sort_by: params.sortBy || 'relevance',
        p_results_count: params.resultsCount ?? 0,
        p_max_history: 50,
      });

      if (error) {
        throw new AppError(`Failed to record search query: ${error.message}`, 500);
      }

      return {
        eventId: data?.eventId ?? null,
      };
    },

    async mergeGuestHistory(userId, items): Promise<SearchHistoryEntry[]> {
      if (items.length > 0) {
        const { error } = await supabase.rpc('merge_guest_search_history_atomic', {
          p_user_id: userId,
          p_items: items,
          p_max_history: 50,
        });

        if (error) {
          throw new AppError(`Failed to merge guest search history: ${error.message}`, 500);
        }
      }

      return getUserHistory(userId, 15);
    },

    async deleteHistoryItem(userId: string, historyId: string): Promise<boolean> {
      const { data, error } = await supabase
        .from('search_history')
        .delete()
        .eq('user_id', userId)
        .eq('id', historyId)
        .select('id');

      if (error) {
        throw new AppError(`Failed to delete search history item: ${error.message}`, 500);
      }

      return Boolean(data && data.length > 0);
    },

    async clearHistory(userId: string): Promise<boolean> {
      const { error } = await supabase
        .from('search_history')
        .delete()
        .eq('user_id', userId);

      if (error) {
        throw new AppError(`Failed to clear search history: ${error.message}`, 500);
      }

      return true;
    },

    async recordClick(params): Promise<boolean> {
      const { data, error } = await supabase.rpc('record_search_click_atomic', {
        p_event_id: params.eventId || null,
        p_user_id: params.userId || null,
        p_query: params.query || '',
        p_product_id: params.productId,
        p_position: params.position,
      });

      if (error) {
        throw new AppError(`Failed to record search click: ${error.message}`, 500);
      }

      return Boolean(data);
    },

    async getAnalyticsSummary(days = 30): Promise<SearchAnalyticsSummary> {
      const { data, error } = await supabase.rpc('get_search_analytics_summary', {
        p_days: days,
      });

      if (error) {
        throw new AppError(`Failed to load search analytics: ${error.message}`, 500);
      }

      const payload = data || {};
      return {
        periodDays: Number(payload.periodDays ?? days),
        totalSearches: Number(payload.totalSearches ?? 0),
        uniqueQueries: Number(payload.uniqueQueries ?? 0),
        zeroResultSearches: Number(payload.zeroResultSearches ?? 0),
        zeroResultRate: Number(payload.zeroResultRate ?? 0),
        clickThroughCount: Number(payload.clickThroughCount ?? 0),
        clickThroughRate: Number(payload.clickThroughRate ?? 0),
        topQueries: Array.isArray(payload.topQueries) ? payload.topQueries : [],
        zeroResultQueries: Array.isArray(payload.zeroResultQueries)
          ? payload.zeroResultQueries
          : [],
        dailyVolume: Array.isArray(payload.dailyVolume) ? payload.dailyVolume : [],
      };
    },
  };
};
