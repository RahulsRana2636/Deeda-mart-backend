import type {
  ModerationStatus,
  ProductReviewSortBy,
  ReviewReportReason,
  ReviewReportStatus,
  ReviewTargetType,
} from '../../domain/entities/ReviewTypes.js';

export interface ProductReviewImageDTO {
  id: string;
  imageUrl: string;
  publicId?: string | null;
  sortOrder: number;
}

export interface ProductReviewDTO {
  id: string;
  productId: string;
  productName?: string | null;
  productImageUrl?: string | null;
  shopId?: string | null;
  shopName?: string | null;
  userId: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  orderId: string;
  sellerOrderId: string;
  orderItemId: string;
  rating: number;
  title: string | null;
  comment: string;
  isVerifiedPurchase: boolean;
  isEdited: boolean;
  editedAt: string | null;
  helpfulCount: number;
  userHasVotedHelpful: boolean;
  reportCount: number;
  moderationStatus: ModerationStatus;
  moderationReason?: string | null;
  moderatedAt?: string | null;
  images: ProductReviewImageDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface ProductRatingSummaryDTO {
  productId: string;
  averageRating: number;
  reviewCount: number;
  verifiedCount: number;
  breakdown: {
    '1': number;
    '2': number;
    '3': number;
    '4': number;
    '5': number;
  };
}

export interface PaginatedProductReviewsDTO {
  summary: ProductRatingSummaryDTO;
  reviews: ProductReviewDTO[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ShopReviewDTO {
  id: string;
  shopId: string;
  shopName?: string | null;
  userId: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  orderId: string;
  sellerOrderId: string;
  shopRating: number;
  deliveryRating: number;
  serviceRating: number;
  feedback: string;
  isVerifiedPurchase: boolean;
  isEdited: boolean;
  editedAt: string | null;
  reportCount: number;
  moderationStatus: ModerationStatus;
  moderationReason?: string | null;
  moderatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShopRatingSummaryDTO {
  shopId: string;
  averageRating: number;
  deliveryRating: number;
  serviceRating: number;
  reviewCount: number;
}

export interface PaginatedShopReviewsDTO {
  summary: ShopRatingSummaryDTO;
  reviews: ShopReviewDTO[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ReviewImageUploadInput {
  imageDataUri?: string;
  imageUrl?: string;
  mimeType?: string;
  fileName?: string;
}

export interface CreateProductReviewInputDTO {
  userId: string;
  userRole: string;
  productId: string;
  orderItemId: string;
  rating: number;
  title?: string | null;
  comment: string;
  images?: ReviewImageUploadInput[];
}

export interface UpdateProductReviewInputDTO {
  reviewId: string;
  actorId: string;
  actorRole: string;
  rating?: number;
  title?: string | null;
  comment?: string;
  keepImageIds?: string[];
  newImages?: ReviewImageUploadInput[];
}

export interface DeleteReviewInputDTO {
  reviewId: string;
  actorId: string;
  actorRole: string;
  reason?: string | null;
}

export interface CreateShopReviewInputDTO {
  userId: string;
  userRole: string;
  sellerOrderId: string;
  shopRating: number;
  deliveryRating: number;
  serviceRating: number;
  feedback: string;
}

export interface UpdateShopReviewInputDTO {
  reviewId: string;
  actorId: string;
  actorRole: string;
  shopRating?: number;
  deliveryRating?: number;
  serviceRating?: number;
  feedback?: string;
}

export interface ProductReviewEligibilityItemDTO {
  orderId: string;
  orderNumber: string;
  sellerOrderId: string;
  orderItemId: string;
  deliveredAt: string | null;
  selectedVariant: Record<string, unknown>;
}

export interface ProductReviewEligibilityDTO {
  canReview: boolean;
  eligibleItems: ProductReviewEligibilityItemDTO[];
  existingReviews: ProductReviewDTO[];
}

export interface PendingReviewOrderItemDTO {
  orderId: string;
  orderNumber: string;
  sellerOrderId: string;
  orderItemId: string;
  productId: string;
  productName: string;
  productImageUrl: string | null;
  shopId: string;
  shopName: string;
  deliveredAt: string | null;
}

export interface PendingShopReviewDTO {
  orderId: string;
  orderNumber: string;
  sellerOrderId: string;
  shopId: string;
  shopName: string;
  deliveredAt: string | null;
}

export interface CustomerMyReviewsDTO {
  productReviews: ProductReviewDTO[];
  shopReviews: ShopReviewDTO[];
  pendingProductItems: PendingReviewOrderItemDTO[];
  pendingShops: PendingShopReviewDTO[];
}

export interface SellerReviewsOverviewDTO {
  shops: Array<{
    id: string;
    name: string;
    averageRating: number;
    deliveryRating: number;
    serviceRating: number;
    reviewCount: number;
  }>;
  summary: {
    totalProductReviews: number;
    averageProductRating: number;
    totalShopReviews: number;
    averageShopRating: number;
    averageDeliveryRating: number;
    averageServiceRating: number;
  };
  productReviews: ProductReviewDTO[];
  shopReviews: ShopReviewDTO[];
}

export interface ReviewReportDTO {
  id: string;
  reviewType: ReviewTargetType;
  productReviewId: string | null;
  shopReviewId: string | null;
  reporterId: string;
  reporterName: string;
  reporterRole: string;
  reason: ReviewReportReason;
  details: string | null;
  status: ReviewReportStatus;
  reviewedBy: string | null;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  createdAt: string;
  reviewPreview?: {
    authorName: string;
    rating: number;
    text: string;
    moderationStatus: ModerationStatus;
    targetName: string;
  } | null;
}

export interface ReportReviewInputDTO {
  reviewType: ReviewTargetType;
  reviewId: string;
  reporterId: string;
  reporterRole: string;
  reason: ReviewReportReason;
  details?: string | null;
}

export interface ReportReviewResultDTO {
  reportId: string;
  reviewType: ReviewTargetType;
  reviewId: string;
  reportCount: number;
  autoFlagged: boolean;
}

export interface ProductReviewQueryOptions {
  productId: string;
  viewerUserId?: string;
  ratingFilter?: number;
  withPhotosOnly?: boolean;
  sortBy?: ProductReviewSortBy;
  page?: number;
  limit?: number;
}

export interface ShopReviewQueryOptions {
  shopId: string;
  sortBy?: 'newest' | 'highest_rating' | 'lowest_rating';
  page?: number;
  limit?: number;
}

export interface AdminReviewFilterOptions {
  reviewType?: ReviewTargetType | 'all';
  moderationStatus?: ModerationStatus | 'all';
  reportedOnly?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export interface AdminModerationActionInputDTO {
  reviewType: ReviewTargetType;
  reviewId: string;
  adminId: string;
  action: 'approve' | 'hide' | 'reject' | 'flag' | 'delete';
  reason?: string | null;
}

export interface AdminUpdateReviewInputDTO {
  reviewType: ReviewTargetType;
  reviewId: string;
  adminId: string;
  rating?: number;
  title?: string | null;
  comment?: string;
  shopRating?: number;
  deliveryRating?: number;
  serviceRating?: number;
  feedback?: string;
  moderationStatus?: ModerationStatus;
  moderationReason?: string | null;
}
