import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertCanMutateReview,
  validateReviewText,
  validateStarRating,
} from '../domain/entities/ReviewTypes.js';
import { createCreateProductReview } from '../application/use-cases/CreateProductReview.js';
import { createUpdateProductReview } from '../application/use-cases/UpdateProductReview.js';
import { createDeleteProductReview } from '../application/use-cases/DeleteProductReview.js';
import { createCreateShopReview } from '../application/use-cases/CreateShopReview.js';
import { createUpdateShopReview } from '../application/use-cases/UpdateShopReview.js';
import { createDeleteShopReview } from '../application/use-cases/DeleteShopReview.js';
import { createToggleHelpfulVote } from '../application/use-cases/ToggleHelpfulVote.js';
import { createReportReview } from '../application/use-cases/ReportReview.js';
import { createAdminReviewModerationUseCases } from '../application/use-cases/AdminReviewModeration.js';
import {
  ForbiddenError,
  ValidationError,
} from '../../../shared/errors/DomainErrors.js';
import { NOTIFICATION_EVENTS } from '../../notifications/domain/events/NotificationEvents.js';

const createFakeEventBus = () => {
  const events: Array<{ eventName: string; payload: any }> = [];
  return {
    events,
    bus: {
      publish: async (ev: any) => {
        events.push(ev);
      },
      publishAsync: (ev: any) => {
        events.push(ev);
      },
      subscribe: () => () => {},
    },
  };
};

const createFakeMediaStorage = () => {
  const deletedPublicIds: string[] = [];
  let seq = 0;
  return {
    deletedPublicIds,
    storage: {
      isConfigured: () => true,
      uploadImage: async () => {
        seq += 1;
        return {
          url: `https://res.cloudinary.com/demo/review_${seq}.jpg`,
          publicId: `reviews/rev_${seq}`,
          provider: 'cloudinary' as const,
          bytes: 1024,
          format: 'jpg',
        };
      },
      deleteImage: async (publicId: string) => {
        deletedPublicIds.push(publicId);
        return true;
      },
    },
  };
};

describe('Phase 10: Reviews & Ratings', () => {
  it('validates star ratings, review text, and shopkeeper RBAC guards', () => {
    assert.equal(validateStarRating(5), 5);
    assert.throws(() => validateStarRating(0), ValidationError);
    assert.throws(() => validateStarRating(6), ValidationError);
    assert.throws(() => validateStarRating(4.5), ValidationError);

    assert.equal(validateReviewText('  Great build quality!  '), 'Great build quality!');
    assert.throws(() => validateReviewText('ok'), ValidationError);

    assert.throws(
      () =>
        assertCanMutateReview({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          reviewAuthorId: 'seller-1',
          action: 'update',
        }),
      ForbiddenError,
    );

    assert.throws(
      () =>
        assertCanMutateReview({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          reviewAuthorId: 'cust-1',
          action: 'delete',
        }),
      ForbiddenError,
    );

    assert.doesNotThrow(() =>
      assertCanMutateReview({
        actorId: 'admin-1',
        actorRole: 'admin',
        reviewAuthorId: 'cust-1',
        action: 'delete',
      }),
    );
  });

  it('CreateProductReview uploads images, persists verified review, and emits REVIEW_SUBMITTED', async () => {
    const { bus, events } = createFakeEventBus();
    const { storage } = createFakeMediaStorage();

    const repo: any = {
      createProductReviewAtomically: async (input: any) => ({
        id: 'pr-1',
        productId: input.productId,
        productName: 'Organic Honey',
        shopId: 'shop-1',
        shopName: 'Fresh Farm',
        userId: input.userId,
        authorName: 'Aarav',
        orderId: 'ord-1',
        sellerOrderId: 'so-1',
        orderItemId: input.orderItemId,
        rating: input.rating,
        title: input.title,
        comment: input.comment,
        isVerifiedPurchase: true,
        isEdited: false,
        editedAt: null,
        helpfulCount: 0,
        userHasVotedHelpful: false,
        reportCount: 0,
        moderationStatus: 'published',
        images: input.images.map((img: any, i: number) => ({
          id: `img-${i + 1}`,
          imageUrl: img.imageUrl,
          publicId: img.publicId,
          sortOrder: i,
        })),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    };

    const createReview = createCreateProductReview({
      reviewRepository: repo,
      mediaStorage: storage,
      eventBus: bus,
      maxImages: 5,
    });

    const created = await createReview({
      userId: 'cust-1',
      userRole: 'user',
      productId: 'prod-1',
      orderItemId: 'oi-1',
      rating: 5,
      title: 'Pure & Tasty',
      comment: 'Arrived intact and tastes authentic.',
      images: [{ imageDataUri: 'data:image/jpeg;base64,AAAA' }],
    });

    assert.equal(created.isVerifiedPurchase, true);
    assert.equal(created.images.length, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].eventName, NOTIFICATION_EVENTS.REVIEW_SUBMITTED);
  });

  it('enforces shopkeeper cannot update or delete product or shop reviews while admin and author can', async () => {
    const { storage, deletedPublicIds } = createFakeMediaStorage();
    const { bus } = createFakeEventBus();

    const sampleProductReview: any = {
      id: 'pr-1',
      productId: 'prod-1',
      shopId: 'shop-1',
      userId: 'cust-1',
      authorName: 'Aarav',
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      orderItemId: 'oi-1',
      rating: 4,
      title: 'Good',
      comment: 'Solid product overall.',
      isVerifiedPurchase: true,
      isEdited: false,
      editedAt: null,
      helpfulCount: 2,
      userHasVotedHelpful: false,
      reportCount: 0,
      moderationStatus: 'published',
      images: [
        { id: 'img-1', imageUrl: 'https://res.cloudinary.com/demo/old.jpg', publicId: 'reviews/old', sortOrder: 0 },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const sampleShopReview: any = {
      id: 'sr-1',
      shopId: 'shop-1',
      userId: 'cust-1',
      authorName: 'Aarav',
      orderId: 'ord-1',
      sellerOrderId: 'so-1',
      shopRating: 5,
      deliveryRating: 5,
      serviceRating: 4,
      feedback: 'Fast delivery and helpful packaging.',
      isVerifiedPurchase: true,
      isEdited: false,
      editedAt: null,
      reportCount: 0,
      moderationStatus: 'published',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    let moderatedCalls = 0;

    const repo: any = {
      findProductReviewById: async () => sampleProductReview,
      findShopReviewById: async () => sampleShopReview,
      updateProductReview: async (input: any) => ({
        ...sampleProductReview,
        rating: input.rating ?? sampleProductReview.rating,
        comment: input.comment ?? sampleProductReview.comment,
        isEdited: true,
      }),
      updateShopReview: async (input: any) => ({
        ...sampleShopReview,
        feedback: input.feedback ?? sampleShopReview.feedback,
        isEdited: true,
      }),
      softDeleteProductReview: async () => {},
      softDeleteShopReview: async () => {},
      moderateReviewAtomically: async (input: any) => {
        moderatedCalls += 1;
        return {
          reviewType: input.reviewType,
          reviewId: input.reviewId,
          action: input.action,
          previousStatus: 'published',
          newStatus: input.action === 'hide' ? 'hidden' : 'published',
        };
      },
    };

    const updateProduct = createUpdateProductReview({ reviewRepository: repo, mediaStorage: storage });
    const deleteProduct = createDeleteProductReview({ reviewRepository: repo, mediaStorage: storage });
    const updateShop = createUpdateShopReview(repo);
    const deleteShop = createDeleteShopReview(repo);
    const adminMod = createAdminReviewModerationUseCases({
      reviewRepository: repo,
      mediaStorage: storage,
      eventBus: bus,
    });

    // Shopkeeper is strictly blocked from updating or deleting any review
    await assert.rejects(
      () =>
        updateProduct({
          reviewId: 'pr-1',
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          rating: 5,
        }),
      ForbiddenError,
    );
    await assert.rejects(
      () =>
        deleteProduct({
          reviewId: 'pr-1',
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
        }),
      ForbiddenError,
    );
    await assert.rejects(
      () =>
        updateShop({
          reviewId: 'sr-1',
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          feedback: 'Edited by seller',
        }),
      ForbiddenError,
    );
    await assert.rejects(
      () =>
        deleteShop({
          reviewId: 'sr-1',
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
        }),
      ForbiddenError,
    );

    // Another customer cannot edit or delete someone else's review
    await assert.rejects(
      () =>
        updateProduct({
          reviewId: 'pr-1',
          actorId: 'cust-2',
          actorRole: 'user',
          rating: 1,
        }),
      ForbiddenError,
    );

    // Author can edit their own review and replace images
    const edited = await updateProduct({
      reviewId: 'pr-1',
      actorId: 'cust-1',
      actorRole: 'user',
      rating: 5,
      comment: 'Updated after 1 month of use, works great!',
      keepImageIds: [],
      newImages: [{ imageDataUri: 'data:image/png;base64,BBBB' }],
    });
    assert.equal(edited.rating, 5);
    assert.equal(edited.isEdited, true);
    assert.deepEqual(deletedPublicIds, ['reviews/old']);

    // Admin can delete any review and clean up images
    const adminDeleted = await deleteProduct({
      reviewId: 'pr-1',
      actorId: 'admin-1',
      actorRole: 'admin',
      reason: 'Policy violation',
    });
    assert.equal(adminDeleted.deleted, true);
    assert.equal(moderatedCalls, 1);

    // Shopkeeper cannot run admin moderation
    await assert.rejects(
      () =>
        adminMod.moderate({
          actorId: 'seller-1',
          actorRole: 'shopkeeper',
          input: { reviewType: 'product', reviewId: 'pr-1', action: 'hide' },
        }),
      ForbiddenError,
    );
  });

  it('handles shop reviews, helpful votes, and review reporting', async () => {
    const { bus, events } = createFakeEventBus();
    const repo: any = {
      createShopReviewAtomically: async (input: any) => ({
        id: 'sr-2',
        shopId: 'shop-1',
        shopName: 'Fresh Farm',
        userId: input.userId,
        authorName: 'Meera',
        orderId: 'ord-2',
        sellerOrderId: input.sellerOrderId,
        shopRating: input.shopRating,
        deliveryRating: input.deliveryRating,
        serviceRating: input.serviceRating,
        feedback: input.feedback,
        isVerifiedPurchase: true,
        isEdited: false,
        editedAt: null,
        reportCount: 0,
        moderationStatus: 'published',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      toggleHelpfulVoteAtomically: async (reviewId: string) => ({
        reviewId,
        helpfulCount: 3,
        userVoted: true,
      }),
      reportReviewAtomically: async (params: any) => ({
        reportId: 'rep-1',
        reviewType: params.reviewType,
        reviewId: params.reviewId,
        reportCount: 3,
        autoFlagged: true,
      }),
    };

    const createShopReview = createCreateShopReview({ reviewRepository: repo, eventBus: bus });
    const shopReview = await createShopReview({
      userId: 'cust-2',
      userRole: 'user',
      sellerOrderId: 'so-2',
      shopRating: 5,
      deliveryRating: 4,
      serviceRating: 5,
      feedback: 'Carefully packed and delivered on schedule.',
    });
    assert.equal(shopReview.deliveryRating, 4);
    assert.equal(shopReview.serviceRating, 5);

    const vote = await createToggleHelpfulVote(repo)({ reviewId: 'pr-1', userId: 'cust-3' });
    assert.equal(vote.userVoted, true);
    assert.equal(vote.helpfulCount, 3);

    const report = await createReportReview({
      reviewRepository: repo,
      eventBus: bus,
      autoFlagThreshold: 3,
    })({
      reviewType: 'product',
      reviewId: 'pr-1',
      reporterId: 'seller-1',
      reporterRole: 'shopkeeper',
      reason: 'fake_review',
      details: 'Competitor spam account',
    });
    assert.equal(report.autoFlagged, true);
    assert.equal(events.some((e) => e.eventName === NOTIFICATION_EVENTS.REVIEW_REPORTED), true);
  });
});
