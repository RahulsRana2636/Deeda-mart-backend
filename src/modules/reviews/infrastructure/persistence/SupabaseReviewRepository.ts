import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CreateProductReviewPersistenceInput,
  CreateShopReviewPersistenceInput,
  ReviewRepository,
  UpdateProductReviewPersistenceInput,
  UpdateShopReviewPersistenceInput,
} from '../../application/ports/ReviewRepository.js';
import type {
  AdminModerationActionInputDTO,
  AdminReviewFilterOptions,
  AdminUpdateReviewInputDTO,
  CustomerMyReviewsDTO,
  PaginatedProductReviewsDTO,
  PaginatedShopReviewsDTO,
  PendingReviewOrderItemDTO,
  PendingShopReviewDTO,
  ProductRatingSummaryDTO,
  ProductReviewDTO,
  ProductReviewEligibilityDTO,
  ProductReviewImageDTO,
  ProductReviewQueryOptions,
  ReportReviewResultDTO,
  ReviewReportDTO,
  SellerReviewsOverviewDTO,
  ShopRatingSummaryDTO,
  ShopReviewDTO,
  ShopReviewQueryOptions,
} from '../../application/dto/ReviewDTO.js';
import type { ReviewReportReason, ReviewReportStatus, ReviewTargetType } from '../../domain/entities/ReviewTypes.js';
import {
  mapProductReviewRow,
  mapReviewImageRow,
  mapReviewReportRow,
  mapShopReviewRow,
  type ProductLookup,
  type ProfileLookup,
  type ShopLookup,
} from '../mappers/ReviewMapper.js';
import { AppError } from '../../../../shared/errors/AppError.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

const mapRpcError = (message: string): Error => {
  if (message.includes('FORBIDDEN') || message.includes('SELF_VOTE_FORBIDDEN') || message.includes('SELF_REPORT_FORBIDDEN')) {
    return new ForbiddenError(message.replace(/^[A-Z_]+:\s*/, ''));
  }
  if (message.includes('NOT_FOUND')) {
    return new NotFoundError(message.replace(/^[A-Z_]+:\s*/, ''));
  }
  if (message.includes('ALREADY_EXISTS') || message.includes('ALREADY_REPORTED') || message.includes('ALREADY_DELETED')) {
    return new ConflictError(message.replace(/^[A-Z_]+:\s*/, ''));
  }
  if (
    message.includes('INVALID_') ||
    message.includes('PRODUCT_MISMATCH') ||
    message.includes('NOT_VERIFIED_DELIVERY') ||
    message.includes('REVIEW_UNAVAILABLE')
  ) {
    return new ValidationError(message.replace(/^[A-Z_]+:\s*/, ''));
  }
  return new AppError(message, 500);
};

export const createSupabaseReviewRepository = (supabase: SupabaseClient): ReviewRepository => {
  const fetchProfilesMap = async (userIds: string[]): Promise<Map<string, ProfileLookup>> => {
    const map = new Map<string, ProfileLookup>();
    const unique = Array.from(new Set(userIds.filter(Boolean)));
    if (unique.length === 0) return map;

    const { data, error } = await supabase
      .from('profiles')
      .select('id, name, avatar_url')
      .in('id', unique);

    if (!error && Array.isArray(data)) {
      for (const p of data) map.set(p.id, p);
    }
    return map;
  };

  const fetchProductsMap = async (productIds: string[]): Promise<Map<string, ProductLookup>> => {
    const map = new Map<string, ProductLookup>();
    const unique = Array.from(new Set(productIds.filter(Boolean)));
    if (unique.length === 0) return map;

    const { data, error } = await supabase
      .from('products')
      .select('id, name, image_url')
      .in('id', unique);

    if (!error && Array.isArray(data)) {
      for (const p of data) map.set(p.id, p);
    }
    return map;
  };

  const fetchShopsMap = async (shopIds: string[]): Promise<Map<string, ShopLookup>> => {
    const map = new Map<string, ShopLookup>();
    const unique = Array.from(new Set(shopIds.filter(Boolean)));
    if (unique.length === 0) return map;

    const { data, error } = await supabase
      .from('shops')
      .select('id, name')
      .in('id', unique);

    if (!error && Array.isArray(data)) {
      for (const s of data) map.set(s.id, s);
    }
    return map;
  };

  const fetchReviewImagesMap = async (
    reviewIds: string[],
  ): Promise<Map<string, ProductReviewImageDTO[]>> => {
    const map = new Map<string, ProductReviewImageDTO[]>();
    const unique = Array.from(new Set(reviewIds.filter(Boolean)));
    if (unique.length === 0) return map;

    const { data, error } = await supabase
      .from('product_review_images')
      .select('*')
      .in('review_id', unique)
      .order('sort_order', { ascending: true });

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const list = map.get(row.review_id) || [];
        list.push(mapReviewImageRow(row));
        map.set(row.review_id, list);
      }
    }
    return map;
  };

  const fetchHelpfulVotesSet = async (
    reviewIds: string[],
    viewerUserId?: string,
  ): Promise<Set<string>> => {
    const set = new Set<string>();
    const unique = Array.from(new Set(reviewIds.filter(Boolean)));
    if (!viewerUserId || unique.length === 0) return set;

    const { data, error } = await supabase
      .from('review_helpful_votes')
      .select('review_id')
      .eq('user_id', viewerUserId)
      .in('review_id', unique);

    if (!error && Array.isArray(data)) {
      for (const row of data) set.add(String(row.review_id));
    }
    return set;
  };

  const hydrateProductReviews = async (
    rows: any[],
    viewerUserId?: string,
  ): Promise<ProductReviewDTO[]> => {
    if (!rows.length) return [];

    const reviewIds = rows.map((r) => r.id);
    const userIds = rows.map((r) => r.user_id);
    const productIds = rows.map((r) => r.product_id);
    const shopIds = rows.map((r) => r.shop_id).filter(Boolean);

    const [profileMap, productMap, shopMap, imagesMap, votedReviewIds] = await Promise.all([
      fetchProfilesMap(userIds),
      fetchProductsMap(productIds),
      fetchShopsMap(shopIds),
      fetchReviewImagesMap(reviewIds),
      fetchHelpfulVotesSet(reviewIds, viewerUserId),
    ]);

    return rows.map((row) =>
      mapProductReviewRow(row, {
        profileMap,
        productMap,
        shopMap,
        imagesMap,
        votedReviewIds,
      }),
    );
  };

  const hydrateShopReviews = async (rows: any[]): Promise<ShopReviewDTO[]> => {
    if (!rows.length) return [];

    const userIds = rows.map((r) => r.user_id);
    const shopIds = rows.map((r) => r.shop_id);

    const [profileMap, shopMap] = await Promise.all([
      fetchProfilesMap(userIds),
      fetchShopsMap(shopIds),
    ]);

    return rows.map((row) => mapShopReviewRow(row, { profileMap, shopMap }));
  };

  const getProductRatingSummary = async (productId: string): Promise<ProductRatingSummaryDTO> => {
    const { data, error } = await supabase
      .from('products')
      .select('id, average_rating, review_count, rating_breakdown')
      .eq('id', productId)
      .maybeSingle();

    if (error) {
      throw new AppError(`Failed to load product rating summary: ${error.message}`, 500);
    }

    const rawBreakdown = (data?.rating_breakdown || {}) as Record<string, unknown>;
    return {
      productId,
      averageRating: Number(data?.average_rating ?? 0),
      reviewCount: Number(data?.review_count ?? 0),
      verifiedCount: Number(data?.review_count ?? 0),
      breakdown: {
        '1': Number(rawBreakdown['1'] ?? 0),
        '2': Number(rawBreakdown['2'] ?? 0),
        '3': Number(rawBreakdown['3'] ?? 0),
        '4': Number(rawBreakdown['4'] ?? 0),
        '5': Number(rawBreakdown['5'] ?? 0),
      },
    };
  };

  const getShopRatingSummary = async (shopId: string): Promise<ShopRatingSummaryDTO> => {
    const { data, error } = await supabase
      .from('shops')
      .select('id, average_rating, delivery_rating, service_rating, review_count')
      .eq('id', shopId)
      .maybeSingle();

    if (error) {
      throw new AppError(`Failed to load shop rating summary: ${error.message}`, 500);
    }

    return {
      shopId,
      averageRating: Number(data?.average_rating ?? 0),
      deliveryRating: Number(data?.delivery_rating ?? 0),
      serviceRating: Number(data?.service_rating ?? 0),
      reviewCount: Number(data?.review_count ?? 0),
    };
  };

  return {
    async createProductReviewAtomically(
      input: CreateProductReviewPersistenceInput,
    ): Promise<ProductReviewDTO> {
      const { data, error } = await supabase.rpc('create_product_review_atomic', {
        p_user_id: input.userId,
        p_product_id: input.productId,
        p_order_item_id: input.orderItemId,
        p_rating: input.rating,
        p_title: input.title,
        p_comment: input.comment,
        p_images: input.images,
      });

      if (error) throw mapRpcError(error.message);

      const reviewId = (data as any)?.reviewId;
      const created = await this.findProductReviewById(reviewId, input.userId);
      if (!created) {
        throw new AppError('Created review could not be loaded.', 500);
      }
      return created;
    },

    async findProductReviewById(
      reviewId: string,
      viewerUserId?: string,
    ): Promise<ProductReviewDTO | null> {
      const { data, error } = await supabase
        .from('product_reviews')
        .select('*')
        .eq('id', reviewId)
        .is('deleted_at', null)
        .maybeSingle();

      if (error) throw new AppError(`Failed to fetch product review: ${error.message}`, 500);
      if (!data) return null;

      const hydrated = await hydrateProductReviews([data], viewerUserId);
      return hydrated[0] || null;
    },

    async updateProductReview(
      input: UpdateProductReviewPersistenceInput,
    ): Promise<ProductReviewDTO> {
      const updatePayload: Record<string, any> = {
        is_edited: true,
        edited_at: new Date().toISOString(),
      };

      if (input.rating !== undefined) updatePayload.rating = input.rating;
      if (input.title !== undefined) updatePayload.title = input.title;
      if (input.comment !== undefined) updatePayload.comment = input.comment;
      if (input.editedByAdmin) {
        if (input.moderationStatus !== undefined) {
          updatePayload.moderation_status = input.moderationStatus;
          updatePayload.moderated_at = new Date().toISOString();
          updatePayload.moderated_by = input.adminId || null;
        }
        if (input.moderationReason !== undefined) {
          updatePayload.moderation_reason = input.moderationReason;
        }
      }

      const { error: updateErr } = await supabase
        .from('product_reviews')
        .update(updatePayload)
        .eq('id', input.reviewId)
        .is('deleted_at', null);

      if (updateErr) {
        throw new AppError(`Failed to update product review: ${updateErr.message}`, 500);
      }

      if (input.keepImageIds !== undefined) {
        const { data: existingImgs } = await supabase
          .from('product_review_images')
          .select('id')
          .eq('review_id', input.reviewId);

        const toDelete = (existingImgs || [])
          .map((row: any) => String(row.id))
          .filter((id) => !input.keepImageIds!.includes(id));

        if (toDelete.length > 0) {
          await supabase.from('product_review_images').delete().in('id', toDelete);
        }
      }

      if (input.addedImages && input.addedImages.length > 0) {
        const { count } = await supabase
          .from('product_review_images')
          .select('*', { count: 'exact', head: true })
          .eq('review_id', input.reviewId);

        const startOrder = Number(count || 0);
        const rows = input.addedImages.map((img, idx) => ({
          review_id: input.reviewId,
          image_url: img.imageUrl,
          public_id: img.publicId || null,
          sort_order: startOrder + idx,
        }));

        const { error: imgErr } = await supabase.from('product_review_images').insert(rows);
        if (imgErr) {
          throw new AppError(`Failed to attach review images: ${imgErr.message}`, 500);
        }
      }

      const updated = await this.findProductReviewById(input.reviewId);
      if (!updated) throw new NotFoundError('Product review not found after update.');
      return updated;
    },

    async softDeleteProductReview(
      reviewId: string,
      actorId: string,
      reason?: string | null,
    ): Promise<void> {
      const { error } = await supabase
        .from('product_reviews')
        .update({
          deleted_at: new Date().toISOString(),
          deleted_by: actorId,
          moderation_reason: reason || null,
        })
        .eq('id', reviewId)
        .is('deleted_at', null);

      if (error) {
        throw new AppError(`Failed to delete product review: ${error.message}`, 500);
      }
    },

    async findProductReviews(
      options: ProductReviewQueryOptions,
    ): Promise<PaginatedProductReviewsDTO> {
      const page = Math.max(1, options.page || 1);
      const limit = Math.min(50, Math.max(1, options.limit || 10));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let reviewIdsWithPhotos: string[] | null = null;
      if (options.withPhotosOnly) {
        const { data: imgRows } = await supabase
          .from('product_review_images')
          .select('review_id');
        reviewIdsWithPhotos = Array.from(
          new Set((imgRows || []).map((r: any) => String(r.review_id))),
        );
        if (reviewIdsWithPhotos.length === 0) {
          const summary = await getProductRatingSummary(options.productId);
          return {
            summary,
            reviews: [],
            pagination: { page, limit, total: 0, totalPages: 0 },
          };
        }
      }

      let query = supabase
        .from('product_reviews')
        .select('*', { count: 'exact' })
        .eq('product_id', options.productId)
        .is('deleted_at', null)
        .in('moderation_status', ['published', 'flagged']);

      if (options.ratingFilter && options.ratingFilter >= 1 && options.ratingFilter <= 5) {
        query = query.eq('rating', options.ratingFilter);
      }
      if (reviewIdsWithPhotos) {
        query = query.in('id', reviewIdsWithPhotos);
      }

      switch (options.sortBy) {
        case 'most_helpful':
          query = query
            .order('helpful_count', { ascending: false })
            .order('created_at', { ascending: false });
          break;
        case 'highest_rating':
          query = query
            .order('rating', { ascending: false })
            .order('created_at', { ascending: false });
          break;
        case 'lowest_rating':
          query = query
            .order('rating', { ascending: true })
            .order('created_at', { ascending: false });
          break;
        case 'newest':
        default:
          query = query.order('created_at', { ascending: false });
          break;
      }

      const [{ data, count, error }, summary] = await Promise.all([
        query.range(from, to),
        getProductRatingSummary(options.productId),
      ]);

      if (error) {
        throw new AppError(`Failed to fetch product reviews: ${error.message}`, 500);
      }

      const reviews = await hydrateProductReviews(data || [], options.viewerUserId);
      const total = count || 0;

      return {
        summary,
        reviews,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    },

    async checkProductEligibility(
      userId: string,
      productId: string,
    ): Promise<ProductReviewEligibilityDTO> {
      const { data: orderRows, error } = await supabase
        .from('orders')
        .select(`
          id,
          order_number,
          seller_orders (
            id,
            status,
            delivered_at,
            order_items (
              id,
              product_id,
              selected_variant
            )
          )
        `)
        .eq('user_id', userId);

      if (error) {
        throw new AppError(`Failed to check review eligibility: ${error.message}`, 500);
      }

      const { data: existingRows, error: revErr } = await supabase
        .from('product_reviews')
        .select('*')
        .eq('user_id', userId)
        .eq('product_id', productId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false });

      if (revErr) {
        throw new AppError(`Failed to check existing reviews: ${revErr.message}`, 500);
      }

      const existingReviews = await hydrateProductReviews(existingRows || [], userId);
      const reviewedOrderItemIds = new Set(existingReviews.map((r) => r.orderItemId));

      const eligibleItems: ProductReviewEligibilityDTO['eligibleItems'] = [];
      for (const order of orderRows || []) {
        for (const so of (order as any).seller_orders || []) {
          const isDelivered =
            ['delivered', 'partially_returned', 'returned'].includes(so.status) ||
            Boolean(so.delivered_at);
          if (!isDelivered) continue;

          for (const oi of so.order_items || []) {
            if (oi.product_id === productId && !reviewedOrderItemIds.has(oi.id)) {
              eligibleItems.push({
                orderId: String((order as any).id),
                orderNumber: String((order as any).order_number),
                sellerOrderId: String(so.id),
                orderItemId: String(oi.id),
                deliveredAt: so.delivered_at ?? null,
                selectedVariant: (oi.selected_variant || {}) as Record<string, unknown>,
              });
            }
          }
        }
      }

      return {
        canReview: eligibleItems.length > 0,
        eligibleItems,
        existingReviews,
      };
    },

    async toggleHelpfulVoteAtomically(
      reviewId: string,
      userId: string,
    ): Promise<{ reviewId: string; helpfulCount: number; userVoted: boolean }> {
      const { data, error } = await supabase.rpc('toggle_review_helpful_vote_atomic', {
        p_review_id: reviewId,
        p_user_id: userId,
      });

      if (error) throw mapRpcError(error.message);

      return {
        reviewId: String((data as any).reviewId),
        helpfulCount: Number((data as any).helpfulCount ?? 0),
        userVoted: Boolean((data as any).userVoted),
      };
    },

    async createShopReviewAtomically(
      input: CreateShopReviewPersistenceInput,
    ): Promise<ShopReviewDTO> {
      const { data, error } = await supabase.rpc('create_shop_review_atomic', {
        p_user_id: input.userId,
        p_seller_order_id: input.sellerOrderId,
        p_shop_rating: input.shopRating,
        p_delivery_rating: input.deliveryRating,
        p_service_rating: input.serviceRating,
        p_feedback: input.feedback,
      });

      if (error) throw mapRpcError(error.message);

      const reviewId = (data as any)?.reviewId;
      const created = await this.findShopReviewById(reviewId);
      if (!created) {
        throw new AppError('Created shop review could not be loaded.', 500);
      }
      return created;
    },

    async findShopReviewById(reviewId: string): Promise<ShopReviewDTO | null> {
      const { data, error } = await supabase
        .from('shop_reviews')
        .select('*')
        .eq('id', reviewId)
        .is('deleted_at', null)
        .maybeSingle();

      if (error) throw new AppError(`Failed to fetch shop review: ${error.message}`, 500);
      if (!data) return null;

      const hydrated = await hydrateShopReviews([data]);
      return hydrated[0] || null;
    },

    async updateShopReview(input: UpdateShopReviewPersistenceInput): Promise<ShopReviewDTO> {
      const updatePayload: Record<string, any> = {
        is_edited: true,
        edited_at: new Date().toISOString(),
      };
      if (input.shopRating !== undefined) updatePayload.shop_rating = input.shopRating;
      if (input.deliveryRating !== undefined) updatePayload.delivery_rating = input.deliveryRating;
      if (input.serviceRating !== undefined) updatePayload.service_rating = input.serviceRating;
      if (input.feedback !== undefined) updatePayload.feedback = input.feedback;
      if (input.editedByAdmin) {
        if (input.moderationStatus !== undefined) {
          updatePayload.moderation_status = input.moderationStatus;
          updatePayload.moderated_at = new Date().toISOString();
          updatePayload.moderated_by = input.adminId || null;
        }
        if (input.moderationReason !== undefined) {
          updatePayload.moderation_reason = input.moderationReason;
        }
      }

      const { error } = await supabase
        .from('shop_reviews')
        .update(updatePayload)
        .eq('id', input.reviewId)
        .is('deleted_at', null);

      if (error) {
        throw new AppError(`Failed to update shop review: ${error.message}`, 500);
      }

      const updated = await this.findShopReviewById(input.reviewId);
      if (!updated) throw new NotFoundError('Shop review not found after update.');
      return updated;
    },

    async softDeleteShopReview(
      reviewId: string,
      actorId: string,
      reason?: string | null,
    ): Promise<void> {
      const { error } = await supabase
        .from('shop_reviews')
        .update({
          deleted_at: new Date().toISOString(),
          deleted_by: actorId,
          moderation_reason: reason || null,
        })
        .eq('id', reviewId)
        .is('deleted_at', null);

      if (error) {
        throw new AppError(`Failed to delete shop review: ${error.message}`, 500);
      }
    },

    async findShopReviews(options: ShopReviewQueryOptions): Promise<PaginatedShopReviewsDTO> {
      const page = Math.max(1, options.page || 1);
      const limit = Math.min(50, Math.max(1, options.limit || 10));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let query = supabase
        .from('shop_reviews')
        .select('*', { count: 'exact' })
        .eq('shop_id', options.shopId)
        .is('deleted_at', null)
        .in('moderation_status', ['published', 'flagged']);

      if (options.sortBy === 'highest_rating') {
        query = query
          .order('shop_rating', { ascending: false })
          .order('created_at', { ascending: false });
      } else if (options.sortBy === 'lowest_rating') {
        query = query
          .order('shop_rating', { ascending: true })
          .order('created_at', { ascending: false });
      } else {
        query = query.order('created_at', { ascending: false });
      }

      const [{ data, count, error }, summary] = await Promise.all([
        query.range(from, to),
        getShopRatingSummary(options.shopId),
      ]);

      if (error) {
        throw new AppError(`Failed to fetch shop reviews: ${error.message}`, 500);
      }

      const reviews = await hydrateShopReviews(data || []);
      const total = count || 0;

      return {
        summary,
        reviews,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    },

    async reportReviewAtomically(params: {
      reviewType: ReviewTargetType;
      reviewId: string;
      reporterId: string;
      reporterRole: string;
      reason: ReviewReportReason;
      details?: string | null;
      autoFlagThreshold: number;
    }): Promise<ReportReviewResultDTO> {
      const { data, error } = await supabase.rpc('report_review_atomic', {
        p_review_type: params.reviewType,
        p_review_id: params.reviewId,
        p_reporter_id: params.reporterId,
        p_reporter_role: params.reporterRole,
        p_reason: params.reason,
        p_details: params.details || null,
        p_auto_flag_threshold: params.autoFlagThreshold,
      });

      if (error) throw mapRpcError(error.message);

      return {
        reportId: String((data as any).reportId),
        reviewType: (data as any).reviewType,
        reviewId: String((data as any).reviewId),
        reportCount: Number((data as any).reportCount ?? 1),
        autoFlagged: Boolean((data as any).autoFlagged),
      };
    },

    async getCustomerMyReviews(userId: string): Promise<CustomerMyReviewsDTO> {
      const [{ data: prodRows }, { data: shopRows }, { data: orderRows }] = await Promise.all([
        supabase
          .from('product_reviews')
          .select('*')
          .eq('user_id', userId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        supabase
          .from('shop_reviews')
          .select('*')
          .eq('user_id', userId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        supabase
          .from('orders')
          .select(`
            id,
            order_number,
            seller_orders (
              id,
              shop_id,
              shop_name_snapshot,
              status,
              delivered_at,
              order_items (
                id,
                product_id,
                product_name,
                product_image_url
              )
            )
          `)
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
      ]);

      const [productReviews, shopReviews] = await Promise.all([
        hydrateProductReviews(prodRows || [], userId),
        hydrateShopReviews(shopRows || []),
      ]);

      const reviewedOrderItemIds = new Set(productReviews.map((r) => r.orderItemId));
      const reviewedSellerOrderIds = new Set(shopReviews.map((r) => r.sellerOrderId));

      const pendingProductItems: PendingReviewOrderItemDTO[] = [];
      const pendingShops: PendingShopReviewDTO[] = [];

      for (const order of orderRows || []) {
        for (const so of (order as any).seller_orders || []) {
          const isDelivered =
            ['delivered', 'partially_returned', 'returned'].includes(so.status) ||
            Boolean(so.delivered_at);
          if (!isDelivered) continue;

          if (!reviewedSellerOrderIds.has(so.id)) {
            pendingShops.push({
              orderId: String((order as any).id),
              orderNumber: String((order as any).order_number),
              sellerOrderId: String(so.id),
              shopId: String(so.shop_id),
              shopName: String(so.shop_name_snapshot),
              deliveredAt: so.delivered_at ?? null,
            });
          }

          for (const oi of so.order_items || []) {
            if (oi.product_id && !reviewedOrderItemIds.has(oi.id)) {
              pendingProductItems.push({
                orderId: String((order as any).id),
                orderNumber: String((order as any).order_number),
                sellerOrderId: String(so.id),
                orderItemId: String(oi.id),
                productId: String(oi.product_id),
                productName: String(oi.product_name),
                productImageUrl: oi.product_image_url ?? null,
                shopId: String(so.shop_id),
                shopName: String(so.shop_name_snapshot),
                deliveredAt: so.delivered_at ?? null,
              });
            }
          }
        }
      }

      return {
        productReviews,
        shopReviews,
        pendingProductItems,
        pendingShops,
      };
    },

    async getSellerReviewsOverview(sellerId: string): Promise<SellerReviewsOverviewDTO> {
      const { data: shopRows, error: shopsErr } = await supabase
        .from('shops')
        .select('id, name, average_rating, delivery_rating, service_rating, review_count')
        .eq('owner_id', sellerId)
        .order('created_at', { ascending: false });

      if (shopsErr) {
        throw new AppError(`Failed to load seller shops: ${shopsErr.message}`, 500);
      }

      const shops = (shopRows || []).map((s: any) => ({
        id: String(s.id),
        name: String(s.name),
        averageRating: Number(s.average_rating ?? 0),
        deliveryRating: Number(s.delivery_rating ?? 0),
        serviceRating: Number(s.service_rating ?? 0),
        reviewCount: Number(s.review_count ?? 0),
      }));

      const shopIds = shops.map((s) => s.id);
      const { data: sellerProducts } = await supabase
        .from('products')
        .select('id')
        .eq('owner_id', sellerId)
        .eq('is_deleted', false);

      const productIds = (sellerProducts || []).map((p: any) => String(p.id));

      const [prodRes, shopRes] = await Promise.all([
        productIds.length > 0
          ? supabase
              .from('product_reviews')
              .select('*')
              .in('product_id', productIds)
              .is('deleted_at', null)
              .in('moderation_status', ['published', 'flagged'])
              .order('created_at', { ascending: false })
              .limit(100)
          : Promise.resolve({ data: [] }),
        shopIds.length > 0
          ? supabase
              .from('shop_reviews')
              .select('*')
              .in('shop_id', shopIds)
              .is('deleted_at', null)
              .in('moderation_status', ['published', 'flagged'])
              .order('created_at', { ascending: false })
              .limit(100)
          : Promise.resolve({ data: [] }),
      ]);

      const [productReviews, shopReviews] = await Promise.all([
        hydrateProductReviews(prodRes.data || []),
        hydrateShopReviews(shopRes.data || []),
      ]);

      const avg = (nums: number[]): number =>
        nums.length === 0 ? 0 : Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));

      return {
        shops,
        summary: {
          totalProductReviews: productReviews.length,
          averageProductRating: avg(productReviews.map((r) => r.rating)),
          totalShopReviews: shopReviews.length,
          averageShopRating: avg(shopReviews.map((r) => r.shopRating)),
          averageDeliveryRating: avg(shopReviews.map((r) => r.deliveryRating)),
          averageServiceRating: avg(shopReviews.map((r) => r.serviceRating)),
        },
        productReviews,
        shopReviews,
      };
    },

    async getAdminReviewsQueue(options: AdminReviewFilterOptions) {
      const limit = Math.min(100, Math.max(1, options.limit || 50));

      const buildProductQuery = () => {
        let q = supabase
          .from('product_reviews')
          .select('*')
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(limit);

        if (options.moderationStatus && options.moderationStatus !== 'all') {
          q = q.eq('moderation_status', options.moderationStatus);
        }
        if (options.reportedOnly) {
          q = q.gt('report_count', 0);
        }
        return q;
      };

      const buildShopQuery = () => {
        let q = supabase
          .from('shop_reviews')
          .select('*')
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(limit);

        if (options.moderationStatus && options.moderationStatus !== 'all') {
          q = q.eq('moderation_status', options.moderationStatus);
        }
        if (options.reportedOnly) {
          q = q.gt('report_count', 0);
        }
        return q;
      };

      const [prodRes, shopRes, reportRes] = await Promise.all([
        options.reviewType === 'shop' ? Promise.resolve({ data: [] }) : buildProductQuery(),
        options.reviewType === 'product' ? Promise.resolve({ data: [] }) : buildShopQuery(),
        supabase
          .from('review_reports')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
      ]);

      const [productReviews, shopReviews] = await Promise.all([
        hydrateProductReviews(prodRes.data || []),
        hydrateShopReviews(shopRes.data || []),
      ]);

      const reportRows = reportRes.data || [];
      const reporterIds = reportRows.map((r: any) => String(r.reporter_id));
      const reporterProfiles = await fetchProfilesMap(reporterIds);

      const previewMap = new Map<string, ReviewReportDTO['reviewPreview']>();
      for (const pr of productReviews) {
        previewMap.set(`product:${pr.id}`, {
          authorName: pr.authorName,
          rating: pr.rating,
          text: pr.comment,
          moderationStatus: pr.moderationStatus,
          targetName: pr.productName || 'Product',
        });
      }
      for (const sr of shopReviews) {
        previewMap.set(`shop:${sr.id}`, {
          authorName: sr.authorName,
          rating: sr.shopRating,
          text: sr.feedback,
          moderationStatus: sr.moderationStatus,
          targetName: sr.shopName || 'Shop',
        });
      }

      const reports = reportRows.map((row: any) =>
        mapReviewReportRow(row, { profileMap: reporterProfiles, previewMap }),
      );

      const term = (options.search || '').trim().toLowerCase();
      const filterText = (str?: string | null) =>
        !term || (str || '').toLowerCase().includes(term);

      return {
        productReviews: productReviews.filter(
          (r) =>
            filterText(r.comment) ||
            filterText(r.title) ||
            filterText(r.productName) ||
            filterText(r.authorName),
        ),
        shopReviews: shopReviews.filter(
          (r) =>
            filterText(r.feedback) ||
            filterText(r.shopName) ||
            filterText(r.authorName),
        ),
        reports,
      };
    },

    async moderateReviewAtomically(input: AdminModerationActionInputDTO) {
      const statusMap: Record<AdminModerationActionInputDTO['action'], string | null> = {
        approve: 'published',
        flag: 'flagged',
        hide: 'hidden',
        reject: 'rejected',
        delete: null,
      };

      const { data, error } = await supabase.rpc('moderate_review_atomic', {
        p_review_type: input.reviewType,
        p_review_id: input.reviewId,
        p_admin_id: input.adminId,
        p_action: input.action,
        p_new_status: statusMap[input.action],
        p_reason: input.reason || null,
      });

      if (error) throw mapRpcError(error.message);

      return {
        reviewType: (data as any).reviewType,
        reviewId: String((data as any).reviewId),
        action: String((data as any).action),
        previousStatus: String((data as any).previousStatus),
        newStatus: String((data as any).newStatus),
      };
    },

    async adminUpdateReview(
      input: AdminUpdateReviewInputDTO,
    ): Promise<ProductReviewDTO | ShopReviewDTO> {
      if (input.reviewType === 'product') {
        const updated = await this.updateProductReview({
          reviewId: input.reviewId,
          rating: input.rating,
          title: input.title,
          comment: input.comment,
          editedByAdmin: true,
          moderationStatus: input.moderationStatus,
          moderationReason: input.moderationReason,
          adminId: input.adminId,
        });

        await supabase.from('review_moderation_logs').insert({
          review_type: 'product',
          review_id: input.reviewId,
          actor_id: input.adminId,
          actor_role: 'admin',
          action: 'admin_edit',
          new_status: updated.moderationStatus,
          reason: input.moderationReason || 'Updated by administrator',
        });

        return updated;
      }

      const updated = await this.updateShopReview({
        reviewId: input.reviewId,
        shopRating: input.shopRating,
        deliveryRating: input.deliveryRating,
        serviceRating: input.serviceRating,
        feedback: input.feedback,
        editedByAdmin: true,
        moderationStatus: input.moderationStatus,
        moderationReason: input.moderationReason,
        adminId: input.adminId,
      });

      await supabase.from('review_moderation_logs').insert({
        review_type: 'shop',
        review_id: input.reviewId,
        actor_id: input.adminId,
        actor_role: 'admin',
        action: 'admin_edit',
        new_status: updated.moderationStatus,
        reason: input.moderationReason || 'Updated by administrator',
      });

      return updated;
    },

    async resolveReviewReport(params: {
      reportId: string;
      adminId: string;
      status: Exclude<ReviewReportStatus, 'pending'>;
      resolutionNotes?: string | null;
    }): Promise<ReviewReportDTO> {
      const { data, error } = await supabase
        .from('review_reports')
        .update({
          status: params.status,
          reviewed_by: params.adminId,
          resolution_notes: params.resolutionNotes || null,
          resolved_at: new Date().toISOString(),
        })
        .eq('id', params.reportId)
        .select('*')
        .maybeSingle();

      if (error) {
        throw new AppError(`Failed to resolve report: ${error.message}`, 500);
      }
      if (!data) {
        throw new NotFoundError('Review report not found.');
      }

      const profileMap = await fetchProfilesMap([String(data.reporter_id)]);
      return mapReviewReportRow(data, { profileMap });
    },
  };
};
