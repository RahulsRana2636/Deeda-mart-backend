export interface GetCustomerOrdersInputDTO {
  userId: string;
  page?: number;
  limit?: number;
  status?: string;
  paymentStatus?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  sort?: 'asc' | 'desc';
}

export interface GetSellerOrdersInputDTO {
  sellerId: string;
  userRole?: string;
  page?: number;
  limit?: number;
  status?: string;
  shopId?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}
