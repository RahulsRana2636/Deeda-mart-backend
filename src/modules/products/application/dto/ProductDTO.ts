export interface ProductResponseDTO {
  id: string;
  name: string;
  price: number;
  quantity: number;
  brand?: string;
  description?: string;
  category?: string;
  image_url?: string;
  color?: string[];
  size?: string[];
  weight?: number;
  height?: number;
  width?: number;
  depth?: number;
  discount_price?: number;
  availability?: string;
  is_deleted?: boolean;
  owner_id?: string;
  shop_id?: string;
  average_rating?: number;
  review_count?: number;
  rating_breakdown?: Record<string, number>;
  rating?: number;
  numReviews?: number;
  created_at?: string;
  updated_at?: string;
}
