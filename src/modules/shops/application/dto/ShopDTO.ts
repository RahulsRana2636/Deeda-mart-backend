export interface ShopResponseDTO {
  id: string;
  name: string;
  location?: string;
  category?: string;
  banner_url?: string;
  owner_id: string;
  commission_rate_bps?: number;
  average_rating?: number;
  delivery_rating?: number;
  service_rating?: number;
  review_count?: number;
  created_at?: string;
}
