export interface Wholesaler {
  id?: string;
  businessName: string;
  location?: string;
  category?: string;
  gstNumber?: string;
  bannerUrl?: string;
  ownerId?: string;
  createdAt?: Date;
}

export const validateWholesalerInput = (wholesaler: { business_name: string; owner_id?: string }): void => {
  if (!wholesaler.business_name || wholesaler.business_name.trim() === '') {
    throw new Error('Business name is required');
  }
};
