export interface CreateWholesalerInput {
  business_name: string;
  location?: string;
  category?: string;
  gst_number?: string;
  banner_url?: string;
  owner_id?: string;
}

export interface WholesalerRepository {
  create(data: CreateWholesalerInput): Promise<any>;
  findAll(): Promise<any[]>;
  count(): Promise<number>;
}
