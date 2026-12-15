import type {
  SearchAnalyticsSummary,
  SearchHistoryEntry,
} from '../../domain/entities/SearchTypes.js';

export interface SearchHistoryRepository {
  getUserHistory(userId: string, limit?: number): Promise<SearchHistoryEntry[]>;
  recordSearch(params: {
    userId?: string | null;
    sessionId?: string | null;
    query: string;
    filters: Record<string, unknown>;
    sortBy: string;
    resultsCount: number;
  }): Promise<{ eventId: string | null }>;
  mergeGuestHistory(
    userId: string,
    items: Array<{ query: string; searchedAt?: string }>,
  ): Promise<SearchHistoryEntry[]>;
  deleteHistoryItem(userId: string, historyId: string): Promise<boolean>;
  clearHistory(userId: string): Promise<boolean>;
  recordClick(params: {
    eventId?: string | null;
    userId?: string | null;
    query: string;
    productId: string;
    position: number;
  }): Promise<boolean>;
  getAnalyticsSummary(days?: number): Promise<SearchAnalyticsSummary>;
}
