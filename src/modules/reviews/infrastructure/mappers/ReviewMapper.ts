import type {
  ProductReviewDTO,
  ProductReviewImageDTO,
  ReviewReportDTO,
  ShopReviewDTO,
} from '../../application/dto/ReviewDTO.js';

export interface ProfileLookup {
  id: string;
  name?: string | null;
  avatar_url?: string | null;
}

export interface ProductLookup {
  id: string;
  name?: string | null;
  image_url?: string | null;
}

export interface ShopLookup {
  id: string;
  name?: string | null;
}

export const mapReviewImageRow = (row: any): ProductReviewImageDTO => ({
  id: String(row.id),
  imageUrl: String(row.image_url),
  publicId: row.public_id ?? null,
  sortOrder: Number(row.sort_order ?? 0),
});

export const mapProductReviewRow = (
  row: any,
  deps?: {
    profileMap?: Map<string, ProfileLookup>;
    productMap?: Map<string, ProductLookup>;
    shopMap?: Map<string, ShopLookup>;
    imagesMap?: Map<string, ProductReviewImageDTO[]>;
    votedReviewIds?: Set<string>;
  },
): ProductReviewDTO => {
  const profile = deps?.profileMap?.get(row.user_id);
  const product = deps?.productMap?.get(row.product_id);
  const shop = row.shop_id ? deps?.shopMap?.get(row.shop_id) : undefined;
  const images = deps?.imagesMap?.get(row.id) || (Array.isArray(row.images) ? row.images.map(mapReviewImageRow) : []);

  return {
    id: String(row.id),
    productId: String(row.product_id),
    productName: product?.name ?? row.product_name ?? null,
    productImageUrl: product?.image_url ?? row.product_image_url ?? null,
    shopId: row.shop_id ?? null,
    shopName: shop?.name ?? row.shop_name ?? null,
    userId: String(row.user_id),
    authorName: profile?.name?.trim() || 'Verified Customer',
    authorAvatarUrl: profile?.avatar_url ?? null,
    orderId: String(row.order_id),
    sellerOrderId: String(row.seller_order_id),
    orderItemId: String(row.order_item_id),
    rating: Number(row.rating),
    title: row.title ?? null,
    comment: String(row.comment),
    isVerifiedPurchase: Boolean(row.is_verified_purchase),
    isEdited: Boolean(row.is_edited),
    editedAt: row.edited_at ?? null,
    helpfulCount: Number(row.helpful_count ?? 0),
    userHasVotedHelpful: deps?.votedReviewIds ? deps.votedReviewIds.has(String(row.id)) : false,
    reportCount: Number(row.report_count ?? 0),
    moderationStatus: row.moderation_status,
    moderationReason: row.moderation_reason ?? null,
    moderatedAt: row.moderated_at ?? null,
    images,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
};

export const mapShopReviewRow = (
  row: any,
  deps?: {
    profileMap?: Map<string, ProfileLookup>;
    shopMap?: Map<string, ShopLookup>;
  },
): ShopReviewDTO => {
  const profile = deps?.profileMap?.get(row.user_id);
  const shop = deps?.shopMap?.get(row.shop_id);

  return {
    id: String(row.id),
    shopId: String(row.shop_id),
    shopName: shop?.name ?? row.shop_name ?? null,
    userId: String(row.user_id),
    authorName: profile?.name?.trim() || 'Verified Customer',
    authorAvatarUrl: profile?.avatar_url ?? null,
    orderId: String(row.order_id),
    sellerOrderId: String(row.seller_order_id),
    shopRating: Number(row.shop_rating),
    deliveryRating: Number(row.delivery_rating),
    serviceRating: Number(row.service_rating),
    feedback: String(row.feedback),
    isVerifiedPurchase: Boolean(row.is_verified_purchase),
    isEdited: Boolean(row.is_edited),
    editedAt: row.edited_at ?? null,
    reportCount: Number(row.report_count ?? 0),
    moderationStatus: row.moderation_status,
    moderationReason: row.moderation_reason ?? null,
    moderatedAt: row.moderated_at ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
};

export const mapReviewReportRow = (
  row: any,
  deps?: {
    profileMap?: Map<string, ProfileLookup>;
    previewMap?: Map<string, ReviewReportDTO['reviewPreview']>;
  },
): ReviewReportDTO => {
  const reporter = deps?.profileMap?.get(row.reporter_id);
  const targetId = row.review_type === 'product' ? row.product_review_id : row.shop_review_id;

  return {
    id: String(row.id),
    reviewType: row.review_type,
    productReviewId: row.product_review_id ?? null,
    shopReviewId: row.shop_review_id ?? null,
    reporterId: String(row.reporter_id),
    reporterName: reporter?.name?.trim() || 'User',
    reporterRole: String(row.reporter_role),
    reason: row.reason,
    details: row.details ?? null,
    status: row.status,
    reviewedBy: row.reviewed_by ?? null,
    resolutionNotes: row.resolution_notes ?? null,
    resolvedAt: row.resolved_at ?? null,
    createdAt: String(row.created_at),
    reviewPreview: targetId ? deps?.previewMap?.get(`${row.review_type}:${targetId}`) ?? null : null,
  };
};
