import type {
  AdminModerationActionInputDTO,
  AdminReviewFilterOptions,
  AdminUpdateReviewInputDTO,
  CustomerMyReviewsDTO,
  PaginatedProductReviewsDTO,
  PaginatedShopReviewsDTO,
  ProductReviewDTO,
  ProductReviewEligibilityDTO,
  ProductReviewQueryOptions,
  ReportReviewResultDTO,
  ReviewReportDTO,
  SellerReviewsOverviewDTO,
  ShopReviewDTO,
  ShopReviewQueryOptions,
} from '../dto/ReviewDTO.js';
import type {
  ModerationStatus,
  ReviewReportReason,
  ReviewReportStatus,
  ReviewTargetType,
} from '../../domain/entities/ReviewTypes.js';

export interface CreateProductReviewPersistenceInput {
  userId: string;
  productId: string;
  orderItemId: string;
  rating: number;
  title: string | null;
  comment: string;
  images: Array<{ imageUrl: string; publicId?: string | null }>;
}

export interface UpdateProductReviewPersistenceInput {
  reviewId: string;
  rating?: number;
  title?: string | null;
  comment?: string;
  keepImageIds?: string[];
  addedImages?: Array<{ imageUrl: string; publicId?: string | null }>;
  editedByAdmin?: boolean;
  moderationStatus?: ModerationStatus;
  moderationReason?: string | null;
  adminId?: string;
}

export interface CreateShopReviewPersistenceInput {
  userId: string;
  sellerOrderId: string;
  shopRating: number;
  deliveryRating: number;
  serviceRating: number;
  feedback: string;
}

export interface UpdateShopReviewPersistenceInput {
  reviewId: string;
  shopRating?: number;
  deliveryRating?: number;
  serviceRating?: number;
  feedback?: string;
  editedByAdmin?: boolean;
  moderationStatus?: ModerationStatus;
  moderationReason?: string | null;
  adminId?: string;
}

export interface ReviewRepository {
  createProductReviewAtomically(input: CreateProductReviewPersistenceInput): Promise<ProductReviewDTO>;
  findProductReviewById(reviewId: string, viewerUserId?: string): Promise<ProductReviewDTO | null>;
  updateProductReview(input: UpdateProductReviewPersistenceInput): Promise<ProductReviewDTO>;
  softDeleteProductReview(reviewId: string, actorId: string, reason?: string | null): Promise<void>;
  findProductReviews(options: ProductReviewQueryOptions): Promise<PaginatedProductReviewsDTO>;
  checkProductEligibility(userId: string, productId: string): Promise<ProductReviewEligibilityDTO>;

  toggleHelpfulVoteAtomically(
    reviewId: string,
    userId: string,
  ): Promise<{ reviewId: string; helpfulCount: number; userVoted: boolean }>;

  createShopReviewAtomically(input: CreateShopReviewPersistenceInput): Promise<ShopReviewDTO>;
  findShopReviewById(reviewId: string): Promise<ShopReviewDTO | null>;
  updateShopReview(input: UpdateShopReviewPersistenceInput): Promise<ShopReviewDTO>;
  softDeleteShopReview(reviewId: string, actorId: string, reason?: string | null): Promise<void>;
  findShopReviews(options: ShopReviewQueryOptions): Promise<PaginatedShopReviewsDTO>;

  reportReviewAtomically(params: {
    reviewType: ReviewTargetType;
    reviewId: string;
    reporterId: string;
    reporterRole: string;
    reason: ReviewReportReason;
    details?: string | null;
    autoFlagThreshold: number;
  }): Promise<ReportReviewResultDTO>;

  getCustomerMyReviews(userId: string): Promise<CustomerMyReviewsDTO>;
  getSellerReviewsOverview(sellerId: string): Promise<SellerReviewsOverviewDTO>;

  getAdminReviewsQueue(options: AdminReviewFilterOptions): Promise<{
    productReviews: ProductReviewDTO[];
    shopReviews: ShopReviewDTO[];
    reports: ReviewReportDTO[];
  }>;
  moderateReviewAtomically(input: AdminModerationActionInputDTO): Promise<{
    reviewType: ReviewTargetType;
    reviewId: string;
    action: string;
    previousStatus: string;
    newStatus: string;
  }>;
  adminUpdateReview(input: AdminUpdateReviewInputDTO): Promise<ProductReviewDTO | ShopReviewDTO>;
  resolveReviewReport(params: {
    reportId: string;
    adminId: string;
    status: Exclude<ReviewReportStatus, 'pending'>;
    resolutionNotes?: string | null;
  }): Promise<ReviewReportDTO>;
}
