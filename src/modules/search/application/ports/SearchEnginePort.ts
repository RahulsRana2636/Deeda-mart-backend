import type {
  ProductSearchQuery,
  ProductSearchResult,
  SearchFacets,
  SearchSuggestionsResult,
} from '../../domain/entities/SearchTypes.js';

export interface SearchEnginePort {
  searchProducts(query: ProductSearchQuery): Promise<ProductSearchResult>;
  getSuggestions(params: {
    query: string;
    userId?: string | null;
    limit?: number;
  }): Promise<SearchSuggestionsResult>;
  getCatalogFacets(query?: Partial<ProductSearchQuery>): Promise<SearchFacets>;
  getTrendingQueries(limit?: number): Promise<Array<{ query: string; searchCount: number }>>;
}
