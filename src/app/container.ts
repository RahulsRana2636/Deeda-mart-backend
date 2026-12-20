import { supabase } from '../infrastructure/database/supabase/supabaseClient.js';
import { tokenService } from '../infrastructure/auth/TokenService.js';
import { passwordHasher } from '../infrastructure/auth/PasswordHasher.js';
import { eventBus } from '../infrastructure/messaging/EventBus.js';
import type { RequestHandler } from 'express';
import { verifyToken, allowRoles } from '../modules/auth/presentation/http/middleware/authMiddleware.js';

// Repositories (Functional Factories)
import { createSupabaseUserRepository } from '../modules/users/infrastructure/persistence/SupabaseUserRepository.js';
import { createSupabaseProductRepository } from '../modules/products/infrastructure/persistence/SupabaseProductRepository.js';
import { createSupabaseShopRepository } from '../modules/shops/infrastructure/persistence/SupabaseShopRepository.js';
import { createSupabaseWholesalerRepository } from '../modules/wholesalers/infrastructure/persistence/SupabaseWholesalerRepository.js';
import { createSupabaseCartRepository } from '../modules/cart/infrastructure/persistence/SupabaseCartRepository.js';
import { CartRepository } from '../modules/cart/application/ports/CartRepository.js';
import { createSupabaseAddressRepository } from '../modules/addresses/infrastructure/persistence/SupabaseAddressRepository.js';
import type { AddressRepository } from '../modules/addresses/application/ports/AddressRepository.js';


// Addresses Use Cases & Controller
import { createAddress } from '../modules/addresses/application/use-cases/CreateAddress.js';
import { getAddressesByUser } from '../modules/addresses/application/use-cases/GetAddressesByUser.js';
import { setDefaultAddress } from '../modules/addresses/application/use-cases/SetDefaultAddress.js';
import { updateAddress } from '../modules/addresses/application/use-cases/UpdateAddress.js';
import { deleteAddress } from '../modules/addresses/application/use-cases/DeleteAddress.js';
import { createAddressController, AddressController } from '../modules/addresses/presentation/http/controllers/AddressController.js';


// Users Use Cases & Controller
import { createGetUserById } from '../modules/users/application/use-cases/GetUserById.js';
import { createGetUserByEmail } from '../modules/users/application/use-cases/GetUserByEmail.js';
import { createCreateUserWithProfile } from '../modules/users/application/use-cases/CreateUserWithProfile.js';
import { createGetAllUsersWithProfiles } from '../modules/users/application/use-cases/GetAllUsersWithProfiles.js';
import { createCountUsers } from '../modules/users/application/use-cases/CountUsers.js';
import {
  createGetMyProfile,
  createUpdateMyProfile,
  createUserController,
  type UserController,
} from '../modules/users/index.js';

// Auth Use Cases & Controller
import { createRegisterUser } from '../modules/auth/application/use-cases/RegisterUser.js';
import { createLoginUser } from '../modules/auth/application/use-cases/LoginUser.js';
import { createGetCurrentUser } from '../modules/auth/application/use-cases/GetCurrentUser.js';
import { createVerifyEmailUseCases } from '../modules/auth/application/use-cases/VerifyEmail.js';
import { createPasswordResetUseCases } from '../modules/auth/application/use-cases/PasswordReset.js';
import { createRefreshSessionUseCase } from '../modules/auth/application/use-cases/RefreshSession.js';
import { createManageSessionsUseCases } from '../modules/auth/application/use-cases/ManageSessions.js';
import { createGoogleOAuthUseCases } from '../modules/auth/application/use-cases/GoogleOAuth.js';
import { createSupabaseAuthSecurityRepository } from '../modules/auth/infrastructure/persistence/SupabaseAuthSecurityRepository.js';
import { createAuthController, AuthController } from '../modules/auth/presentation/http/controllers/AuthController.js';

// Products Use Cases & Controller
import { createCreateProduct } from '../modules/products/application/use-cases/CreateProduct.js';
import { createGetAllProducts } from '../modules/products/application/use-cases/GetAllProducts.js';
import { createGetProductById } from '../modules/products/application/use-cases/GetProductById.js';
import { createUpdateProduct } from '../modules/products/application/use-cases/UpdateProduct.js';
import { createDeleteProduct } from '../modules/products/application/use-cases/DeleteProduct.js';
import { createGetProductsByOwner } from '../modules/products/application/use-cases/GetProductsByOwner.js';
import { createGetPaginatedProductsForAdmin } from '../modules/products/application/use-cases/GetPaginatedProductsForAdmin.js';
import { createCountProducts } from '../modules/products/application/use-cases/CountProducts.js';
import { createProductController, ProductController } from '../modules/products/presentation/http/controllers/ProductController.js';

// Shops Use Cases & Controller
import { createCreateShop } from '../modules/shops/application/use-cases/CreateShop.js';
import { createGetAllShops } from '../modules/shops/application/use-cases/GetAllShops.js';
import { createGetShopById } from '../modules/shops/application/use-cases/GetShopById.js';
import { createGetShopsByOwner } from '../modules/shops/application/use-cases/GetShopsByOwner.js';
import { createUpdateShop } from '../modules/shops/application/use-cases/UpdateShop.js';
import { createDeleteShop } from '../modules/shops/application/use-cases/DeleteShop.js';
import { createCountShops } from '../modules/shops/application/use-cases/CountShops.js';
import { createShopController, ShopController } from '../modules/shops/presentation/http/controllers/ShopController.js';

// Wholesalers Use Cases & Controller
import { createCreateWholesaler } from '../modules/wholesalers/application/use-cases/CreateWholesaler.js';
import { createGetAllWholesalers } from '../modules/wholesalers/application/use-cases/GetAllWholesalers.js';
import { createCountWholesalers } from '../modules/wholesalers/application/use-cases/CountWholesalers.js';
import { createWholesalerController, WholesalerController } from '../modules/wholesalers/presentation/http/controllers/WholesalerController.js';

// Admin Use Cases & Controller
import { createGetDashboardStats } from '../modules/admin/application/use-cases/GetDashboardStats.js';
import {
  createSupabaseAdminRepository,
  createAdminMarketplaceUseCases,
  createAdminController,
  type AdminController,
  type AdminRepository,
} from '../modules/admin/index.js';

// Catalog Module (Categories & Brands - Phase 13)
import {
  createSupabaseCatalogRepository,
  createCatalogUseCases,
  createCatalogController,
  type CatalogController,
  type CatalogRepository,
} from '../modules/catalog/index.js';

// Checkout Module
import {
  createCheckoutController,
  type CheckoutController,
  createPreviewCheckout,
  createCheckoutCartAdapter,
  createCheckoutProductAdapter,
  createCheckoutAddressAdapter,
  createCheckoutCouponAdapter,
  createCheckoutPromotionAdapter,
  createCheckoutLoyaltyAdapter,
} from '../modules/checkout/index.js';

// Coupons Module (Phase 11)
import {
  createSupabaseCouponRepository,
  createCreateCoupon,
  createUpdateCoupon,
  createToggleCouponStatus,
  createDeleteCoupon,
  createListCoupons,
  createGetCouponById,
  createValidateCoupon,
  createGetEligibleCouponsForUser,
  createGetMyCouponsOverview,
  createCouponController,
  type CouponController,
  type CouponRepository,
} from '../modules/coupons/index.js';

// Promotions & Loyalty Modules (Phase 11 Part 2)
import {
  createSupabasePromotionRepository,
  createCreatePromotion,
  createUpdatePromotion,
  createTogglePromotionStatus,
  createDeletePromotion,
  createListPromotions,
  createGetPromotionById,
  createGetActiveDealsOverview,
  createGetActiveCampaigns,
  createGetProductOffers,
  createGetShopActivePromotions,
  createEvaluatePromotionsForCart,
  createEnrichProductsWithOffers,
  createPromotionController,
  type PromotionController,
  type PromotionRepository,
} from '../modules/promotions/index.js';
import {
  createSupabaseLoyaltyRepository,
  createGetMyLoyaltyOverview,
  createValidateReferralCode,
  createApplyReferralCode,
  createEvaluateLoyaltyForOrderPreview,
  createGetLoyaltySettings,
  createUpdateLoyaltySettings,
  createAdminAdjustLoyaltyPoints,
  createGetAdminLoyaltyOverview,
  createLoyaltyController,
  type LoyaltyController,
  type LoyaltyRepository,
} from '../modules/loyalty/index.js';

import {
  createSupabaseSupportRepository,
  createSupabaseSupportReferenceValidator,
  createMockSmsTransport,
  createTwilioSmsTransport,
  createNoopWhatsAppTransport,
  createSupportCommunicationDispatcher,
  createCreateSupportTicket,
  createGetCustomerTickets,
  createGetTicketDetail,
  createGetGuestTicketByNumber,
  createAddTicketMessage,
  createListAdminSupportTickets,
  createGetAdminSupportDashboard,
  createAssignSupportTicket,
  createUpdateTicketStatus,
  createUpdateTicketPriority,
  createEscalateSupportTicket,
  createResolveSupportTicket,
  createGetCustomerCommunicationHistory,
  createSupportController,
  type SupportController,
  type SupportTicketRepository,
} from '../modules/support/index.js';

// Orders Module
import {
  createSupabaseOrderRepository,
  createCreateOrder,
  createGetOrderById,
  createGetOrdersByUser,
  createCancelOrder,
  createCancelSellerOrder,
  createGetOrderStatus,
  createGetSellerOrders,
  createUpdateOrderStatus,
  createReorderOrder,
  createGetOrderInvoice,
  createOrderController,
  type OrderController,
  type OrderRepository,
} from '../modules/orders/index.js';

// Payments Module
import {
  createSupabasePaymentRepository,
  createSupabaseRefundRepository,
  createOrderPaymentAdapter,
  createRazorpayPaymentGatewayAdapter,
  createInitiatePayment,
  createAbortPayment,
  createTimeoutPayment,
  createHandlePaymentWebhook,
  createProcessOrderRefund,
  createRefundLifecycleUseCases,
  createPaymentController,
  type PaymentController,
  type PaymentRepository,
  type RefundRepository,
} from '../modules/payments/index.js';
// Returns & Disputes Modules (Phase 8)
import {
  createSupabaseReturnRepository,
  createCreateReturnRequest,
  createReviewReturnRequest,
  createProcessReturnStep,
  createGetReturns,
  createReturnController,
  type ReturnController,
  type ReturnRepository,
} from '../modules/returns/index.js';
import {
  createSupabaseDisputeRepository,
  createCreateDispute,
  createGetDisputes,
  createAddDisputeMessage,
  createResolveDispute,
  createDisputeController,
  type DisputeController,
  type DisputeRepository,
} from '../modules/disputes/index.js';
// Inventory Module
import {
  createSupabaseInventoryRepository,
  createInventoryAlertService,
  createReservationExpiryWorker,
  createAdjustProductStock,
  createBulkUpdateStock,
  createGetInventoryOverview,
  createGetInventoryMovements,
  createGetActiveReservations,
  createRunInventoryReconciliation,
  createExpireReservations,
  createInventoryController,
  type InventoryController,
  type InventoryRepository,
  type ReservationExpiryWorker,
} from '../modules/inventory/index.js';
import type { CartProductStockPort } from '../modules/cart/application/use-cases/AddToCart.js';
import type { Server as HttpServer } from 'node:http';
// Notifications Module
import {
  createResendHttpTransport,
  createSupabaseEmailLogRepository,
  createSupabaseNotificationDataResolver,
  createSupabaseNotificationRepository,
  createSupabaseNotificationPreferenceRepository,
  createSupabaseNotificationOutboxRepository,
  createMutableRealtimeNotifier,
  createSocketIONotificationGateway,
  createSendNotificationEmail,
  createSendNotification,
  createGetEmailLogs,
  createRetryEmailLog,
  createGetNotifications,
  createGetUnreadNotificationCount,
  createMarkNotificationAsRead,
  createMarkAllNotificationsAsRead,
  createGetNotificationPreferences,
  createUpdateNotificationPreference,
  createPublishPlatformAlert,
  createNotificationOrchestrator,
  createEmailRetryWorker,
  createNotificationWorker,
  createNotificationController,
  type EmailRetryWorker,
  type EmailTransportPort,
  type NotificationWorker,
  type SocketIONotificationGateway,
  type NotificationController,
} from '../modules/notifications/index.js';
import { config } from '../config/env.config.js';
import { createCorsOriginValidator } from '../config/cors.js';
import { createCloudinaryMediaAdapter, type MediaStoragePort } from '../infrastructure/media/index.js';
import { memoryCache } from '../infrastructure/cache/MemoryCache.js';
import {
  createSupabaseMediaAssetRepository,
  createMediaUseCases,
  createMediaController,
  type MediaAssetRepository,
  type MediaUseCases,
  type MediaController,
} from '../modules/media/index.js';
import {
  createSupabaseCmsRepository,
  createCmsUseCases,
  createCmsController,
  type CmsRepository,
  type CmsUseCases,
  type CmsController,
} from '../modules/cms/index.js';
import { createProductImagesUseCases } from '../modules/products/application/use-cases/ProductImagesUseCases.js';
import { createShopGalleryUseCases } from '../modules/shops/application/use-cases/ShopGalleryUseCases.js';
import {
  createSupabaseShipmentRepository,
  createMockShippingProvider,
  createShippingProviderRegistry,
  createGetCouriers,
  createGetShippingRates,
  createCreateShipment,
  createAssignCourier,
  createSchedulePickup,
  createGetShippingLabel,
  createTrackShipment,
  createUpdateShipmentStatus,
  createRecordFailedDelivery,
  createConfirmDelivery,
  createCancelShipment,
  createHandleCourierWebhook,
  createListShipments,
  createShipmentController,
  type ShipmentController,
  type ShipmentRepository,
} from '../modules/shipments/index.js';
import {
  createSupabaseDocumentRepository,
  createDocumentPdfService,
  createDocumentTokenService,
  createIssueOrderSummary,
  createIssueSellerInvoice,
  createIssuePaymentReceipt,
  createIssueCreditNote,
  createListDocuments,
  createGetDocumentById,
  createGetOrderDocuments,
  createDownloadDocument,
  createResendDocumentEmail,
  createGetGstSummary,
  createDocumentEventCoordinator,
  createDocumentController,
  type DocumentController,
  type DocumentRepository,
  type PlatformBillingConfig,
} from '../modules/documents/index.js';

import {
  createSupabaseReviewRepository,
  createCheckProductReviewEligibility,
  createCreateProductReview,
  createUpdateProductReview,
  createDeleteProductReview,
  createGetProductReviews,
  createToggleHelpfulVote,
  createCreateShopReview,
  createUpdateShopReview,
  createDeleteShopReview,
  createGetShopReviews,
  createReportReview,
  createGetMyReviews,
  createGetSellerReviews,
  createAdminReviewModerationUseCases,
  createReviewController,
  type ReviewController,
  type ReviewRepository,
} from '../modules/reviews/index.js';
import {
  createSupabaseEngagementRepository,
  createGetWishlist,
  createGetWishlistIds,
  createAddToWishlist,
  createToggleWishlist,
  createUpdateWishlistPreferences,
  createRemoveFromWishlist,
  createRecordProductView,
  createGetRecentlyViewed,
  createMergeGuestRecentlyViewed,
  createRemoveRecentlyViewedItem,
  createClearRecentlyViewed,
  createHydrateGuestRecentlyViewed,
  createSubscribeProductAlert,
  createUnsubscribeProductAlert,
  createGetMyProductAlerts,
  createGetProductAlertStatus,
  createGetRelatedProducts,
  createGetFrequentlyBoughtTogether,
  createGetProductRecommendations,
  createEngagementController,
  type EngagementController,
  type EngagementRepository,
} from '../modules/engagement/index.js';
import {
  createPostgresSearchEngineAdapter,
  createSupabaseSearchHistoryRepository,
  createSearchProducts,
  createGetSearchSuggestions,
  createGetSearchFacets,
  createGetTrendingSearches,
  createGetSearchHistory,
  createRecordSearchQuery,
  createMergeGuestSearchHistory,
  createDeleteSearchHistoryItem,
  createClearSearchHistory,
  createRecordSearchClick,
  createGetSearchAnalyticsSummary,
  createSearchController,
  type SearchController,
  type SearchEnginePort,
  type SearchHistoryRepository,
} from '../modules/search/index.js';
import {
  createSupabaseFinanceRepository,
  createManualPayoutGatewayAdapter,
  createGetSellerFinanceOverview,
  createManageSellerPayoutAccounts,
  createRequestSellerSettlement,
  createCancelSellerSettlement,
  createAdminSettlementUseCases,
  createAdminPlatformEarningsUseCases,
  createFinanceController,
  type FinanceController,
  type FinanceRepository,
} from '../modules/finance/index.js';

export interface Container {
  authController: AuthController;
  userController: UserController;
  productController: ProductController;
  shopController: ShopController;
  wholesalerController: WholesalerController;
  adminController: AdminController;
  adminRepository: AdminRepository;
  catalogController: CatalogController;
  catalogRepository: CatalogRepository;
  addressController: AddressController;
  checkoutController: CheckoutController;
  orderController: OrderController;
  paymentController: PaymentController;
  inventoryController: InventoryController;
  notificationController: NotificationController;
  shipmentController: ShipmentController;
  returnController: ReturnController;
  disputeController: DisputeController;
  supportController: SupportController;
  supportRepository: SupportTicketRepository;
  documentController: DocumentController;
  documentRepository: DocumentRepository;
  reviewController: ReviewController;
  reviewRepository: ReviewRepository;
  engagementController: EngagementController;
  engagementRepository: EngagementRepository;
  searchController: SearchController;
  searchEngine: SearchEnginePort;
  searchHistoryRepository: SearchHistoryRepository;
  couponController: CouponController;
  couponRepository: CouponRepository;
  promotionController: PromotionController;
  promotionRepository: PromotionRepository;
  loyaltyController: LoyaltyController;
  loyaltyRepository: LoyaltyRepository;
  financeController: FinanceController;
  financeRepository: FinanceRepository;
  mediaStorage: MediaStoragePort;
  mediaAssetRepository: MediaAssetRepository;
  mediaUseCases: MediaUseCases;
  mediaController: MediaController;
  cmsRepository: CmsRepository;
  cmsUseCases: CmsUseCases;
  cmsController: CmsController;
  shipmentRepository: ShipmentRepository;
  returnRepository: ReturnRepository;
  disputeRepository: DisputeRepository;
  refundRepository: RefundRepository;
  emailTransport: EmailTransportPort;
  emailRetryWorker: EmailRetryWorker;
  notificationWorker: NotificationWorker;
  reservationExpiryWorker: ReservationExpiryWorker;
  initRealtime: (httpServer: HttpServer) => SocketIONotificationGateway;
  cartRepository: CartRepository;
  cartProductStockPort: CartProductStockPort;
  authenticate: RequestHandler;
  allowRoles: (...roles: string[]) => RequestHandler;
  addressRepository: AddressRepository;
  orderRepository: OrderRepository;
  paymentRepository: PaymentRepository;
  inventoryRepository: InventoryRepository;
}

export const createContainer = (): Container => {
  let wakeupNotificationWorker: () => void = () => {};
  const triggerNotificationOutboxWakeup = () => wakeupNotificationWorker();

  // 1. Repositories (Functional Factories)
  const userRepository = createSupabaseUserRepository(supabase);
  const productRepository = createSupabaseProductRepository(supabase);
  const shopRepository = createSupabaseShopRepository(supabase);
  const wholesalerRepository = createSupabaseWholesalerRepository(supabase);
  const cartRepository = createSupabaseCartRepository(supabase);
  const addressRepository = createSupabaseAddressRepository(supabase);
  const inventoryRepository = createSupabaseInventoryRepository(supabase);
  const mediaStorage = createCloudinaryMediaAdapter({
    cloudName: config.CLOUDINARY_CLOUD_NAME,
    apiKey: config.CLOUDINARY_API_KEY,
    apiSecret: config.CLOUDINARY_API_SECRET,
    baseFolder: config.CLOUDINARY_BASE_FOLDER,
    mockFallback: config.MOCK_MEDIA_FALLBACK,
  });
  const mediaAssetRepository = createSupabaseMediaAssetRepository(supabase);
  const mediaUseCases = createMediaUseCases({
    mediaAssetRepository,
    mediaStorage,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
  });
  const mediaController = createMediaController(mediaUseCases);
  const inventoryAlertService = createInventoryAlertService({
    inventoryRepository,
    eventBus,
    defaultLowStockThreshold: config.LOW_STOCK_THRESHOLD,
  });

  const cartProductStockPort: CartProductStockPort = {
    async getAvailableProductStock(productId: string) {
      const product = await productRepository.findById(productId);
      if (!product) return null;
      const onHand = Number(product.quantity ?? 0);
      const reserved = Number(product.reserved_quantity ?? 0);
      const availableQuantity =
        product.available_quantity !== undefined && product.available_quantity !== null
          ? Number(product.available_quantity)
          : Math.max(0, onHand - reserved);
      return {
        id: product.id,
        name: product.name,
        availability: product.availability || 'In Stock',
        availableQuantity,
        trackInventory: product.track_inventory !== false,
      };
    },
  };

  // 2. Users Use Cases (Closures)
  const getUserById = createGetUserById({ userRepository });
  const getUserByEmail = createGetUserByEmail({ userRepository });
  const createUserWithProfile = createCreateUserWithProfile({ userRepository });
  const getAllUsersWithProfiles = createGetAllUsersWithProfiles({ userRepository });
  const countUsers = createCountUsers({ userRepository });
  const getMyProfile = createGetMyProfile({ userRepository });
  const updateMyProfile = createUpdateMyProfile({
    userRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
  });
  const authSecurityRepository = createSupabaseAuthSecurityRepository(supabase);
  const userController = createUserController({
    getMyProfile,
    updateMyProfile,
    userRepository,
    passwordHasher,
    authSecurityRepository,
    eventBus,
  });

  // 2B. Promotions & Loyalty Repositories (needed by Auth referral & Product enrichment)
  const promotionRepository = createSupabasePromotionRepository(supabase);
  const loyaltyRepository = createSupabaseLoyaltyRepository(supabase);
  const validateReferralCode = createValidateReferralCode(loyaltyRepository);
  const applyReferralCode = createApplyReferralCode(loyaltyRepository);
  const enrichProductsWithOffers = createEnrichProductsWithOffers(promotionRepository);

  // 3. Auth Use Cases & Controller
  const referralPort = {
    ensureAccount: (uid: string) => loyaltyRepository.ensureAccount(uid),
    applyReferralCode,
    validateReferralCode,
  };
  const registerUser = createRegisterUser({
    userRepository,
    passwordHasher,
    mediaStorage,
    eventBus,
    referralPort,
    authSecurityRepository,
    tokenService,
  });
  const loginUser = createLoginUser({
    userRepository,
    passwordHasher,
    tokenService,
    authSecurityRepository,
    eventBus,
  });
  const getCurrentUser = createGetCurrentUser({ userRepository, authSecurityRepository });
  const refreshSession = createRefreshSessionUseCase({
    userRepository,
    authSecurityRepository,
    tokenService,
  });
  const verifyEmailUseCases = createVerifyEmailUseCases({
    userRepository,
    authSecurityRepository,
    tokenService,
    eventBus,
  });
  const passwordResetUseCases = createPasswordResetUseCases({
    userRepository,
    authSecurityRepository,
    passwordHasher,
    tokenService,
    eventBus,
  });
  const googleOAuthUseCases = createGoogleOAuthUseCases({
    userRepository,
    authSecurityRepository,
    tokenService,
    referralPort,
    eventBus,
  });
  const manageSessionsUseCases = createManageSessionsUseCases(authSecurityRepository);
  const authController = createAuthController({
    registerUser,
    loginUser,
    getCurrentUser,
    authSecurityRepository,
    refreshSession,
    verifyEmailUseCases,
    passwordResetUseCases,
    googleOAuthUseCases,
    manageSessionsUseCases,
  });

  // 4. Products Use Cases & Controller
  const createProduct = createCreateProduct({
    productRepository,
    shopRepository,
    inventoryRepository,
    mediaStorage,
    mediaUseCases,
  });
  const getAllProducts = createGetAllProducts({ productRepository, enrichProductsWithOffers });
  const getProductById = createGetProductById({ productRepository, enrichProductsWithOffers });
  const updateProduct = createUpdateProduct({
    productRepository,
    shopRepository,
    inventoryRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
    eventBus,
    lowStockThreshold: config.LOW_STOCK_THRESHOLD,
    onOutboxWakeup: triggerNotificationOutboxWakeup,
  });
  const deleteProduct = createDeleteProduct({ productRepository });
  const getProductsByOwner = createGetProductsByOwner({ productRepository });
  const getPaginatedProductsForAdmin = createGetPaginatedProductsForAdmin({ productRepository });
  const countProducts = createCountProducts({ productRepository });
  const productImagesUseCases = createProductImagesUseCases({
    productRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
  });
  const productController = createProductController({
    createProduct,
    getAllProducts,
    getProductById,
    updateProduct,
    deleteProduct,
    getProductsByOwner,
    getPaginatedProductsForAdmin,
    productImagesUseCases,
  });

  // 5. Shops Use Cases & Controller
  const createShop = createCreateShop({ shopRepository, mediaStorage, mediaUseCases, eventBus });
  const getAllShops = createGetAllShops({ shopRepository });
  const getShopById = createGetShopById({ shopRepository });
  const getShopsByOwner = createGetShopsByOwner({ shopRepository });
  const updateShop = createUpdateShop({
    shopRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
  });
  const deleteShop = createDeleteShop({
    shopRepository,
    mediaStorage,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
  });
  const countShops = createCountShops({ shopRepository });
  const shopGalleryUseCases = createShopGalleryUseCases({
    shopRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
  });
  const shopController = createShopController({
    createShop,
    getAllShops,
    getShopById,
    getShopsByOwner,
    updateShop,
    deleteShop,
    getProductsByOwner,
    shopGalleryUseCases,
    submitShopKyc: (params) => shopRepository.submitKycDocuments!(params),
  });

  // 6. Wholesalers Use Cases & Controller
  const createWholesaler = createCreateWholesaler({ wholesalerRepository, mediaStorage });
  const getAllWholesalers = createGetAllWholesalers({ wholesalerRepository });
  const countWholesalers = createCountWholesalers({ wholesalerRepository });
  const wholesalerController = createWholesalerController({
    createWholesaleShop: createWholesaler,
    getAllWholesaleShops: getAllWholesalers,
  });

  // 7. Catalog Module (Categories & Brands)
  const catalogRepository = createSupabaseCatalogRepository(supabase);
  const catalogUseCases = createCatalogUseCases({ catalogRepository, mediaStorage, mediaUseCases });
  const catalogController = createCatalogController(catalogUseCases);

  // 8. Addresses Use Cases & Controller
  const createAddressUseCase = createAddress(addressRepository);
  const getAddressesByUserUseCase = getAddressesByUser(addressRepository);
  const setDefaultAddressUseCase = setDefaultAddress(addressRepository);
  const updateAddressUseCase = updateAddress(addressRepository);
  const deleteAddressUseCase = deleteAddress(addressRepository);
  const addressController = createAddressController(
    createAddressUseCase,
    getAddressesByUserUseCase,
    setDefaultAddressUseCase,
    updateAddressUseCase,
    deleteAddressUseCase,
  );

  // 9. Coupons & Checkout Adapters, Use Cases & Controllers
  const couponRepository = createSupabaseCouponRepository(supabase);
  const validateCoupon = createValidateCoupon(couponRepository);
  const getEligibleCoupons = createGetEligibleCouponsForUser(couponRepository);
  const getMyCouponsOverview = createGetMyCouponsOverview(couponRepository);
  const couponController = createCouponController({
    createCoupon: createCreateCoupon(couponRepository),
    updateCoupon: createUpdateCoupon(couponRepository),
    toggleCouponStatus: createToggleCouponStatus(couponRepository),
    deleteCoupon: createDeleteCoupon(couponRepository),
    listCoupons: createListCoupons(couponRepository),
    getCouponById: createGetCouponById(couponRepository),
    validateCoupon,
    getEligibleCoupons,
    getMyCouponsOverview,
  });

  const evaluatePromotionsForCart = createEvaluatePromotionsForCart(promotionRepository);
  const evaluateLoyaltyForOrderPreview = createEvaluateLoyaltyForOrderPreview(loyaltyRepository);

  const promotionController = createPromotionController({
    createPromotion: createCreatePromotion(promotionRepository, mediaStorage),
    updatePromotion: createUpdatePromotion(promotionRepository, mediaStorage),
    togglePromotionStatus: createTogglePromotionStatus(promotionRepository),
    deletePromotion: createDeletePromotion(promotionRepository),
    listPromotions: createListPromotions(promotionRepository),
    getPromotionById: createGetPromotionById(promotionRepository),
    getActiveDealsOverview: createGetActiveDealsOverview(promotionRepository),
    getActiveCampaigns: createGetActiveCampaigns(promotionRepository),
    getProductOffers: createGetProductOffers(promotionRepository),
    getShopActivePromotions: createGetShopActivePromotions(promotionRepository),
    productLookup: {
      getProductSummaryById: async (productId: string) => {
        const p = await productRepository.findById(productId);
        if (!p || !p.shop_id) return null;
        return {
          id: p.id,
          shopId: p.shop_id,
          category: p.category ?? null,
          price: Number(p.price || 0),
          discountPrice: p.discount_price !== undefined ? p.discount_price : null,
        };
      },
    },
  });

  const loyaltyController = createLoyaltyController({
    getMyLoyaltyOverview: createGetMyLoyaltyOverview(loyaltyRepository),
    validateReferralCode,
    applyReferralCode,
    getLoyaltySettings: createGetLoyaltySettings(loyaltyRepository),
    updateLoyaltySettings: createUpdateLoyaltySettings(loyaltyRepository),
    adminAdjustLoyaltyPoints: createAdminAdjustLoyaltyPoints(loyaltyRepository),
    getAdminLoyaltyOverview: createGetAdminLoyaltyOverview(loyaltyRepository),
  });

  const checkoutCartPort = createCheckoutCartAdapter(cartRepository);
  const checkoutProductPort = createCheckoutProductAdapter(productRepository);
  const checkoutAddressPort = createCheckoutAddressAdapter(addressRepository);
  const checkoutCouponPort = createCheckoutCouponAdapter(validateCoupon);
  const checkoutPromotionPort = createCheckoutPromotionAdapter(evaluatePromotionsForCart);
  const checkoutLoyaltyPort = createCheckoutLoyaltyAdapter(evaluateLoyaltyForOrderPreview);

  const previewCheckout = createPreviewCheckout({
    cartRepository: checkoutCartPort,
    productRepository: checkoutProductPort,
    addressRepository: checkoutAddressPort,
    couponPort: checkoutCouponPort,
    promotionPort: checkoutPromotionPort,
    loyaltyPort: checkoutLoyaltyPort,
  });

  const checkoutController = createCheckoutController(previewCheckout);

  // 10. Payments Primitives & Timeout Helper (initialized before Orders read-side lazy expiry)
  const paymentRepository = createSupabasePaymentRepository(supabase);
  const orderPaymentPort = createOrderPaymentAdapter(supabase);
  const paymentGateway = createRazorpayPaymentGatewayAdapter({
    keyId: config.RAZORPAY_KEY_ID,
    keySecret: config.RAZORPAY_KEY_SECRET,
    webhookSecret: config.RAZORPAY_WEBHOOK_SECRET,
  });

  const timeoutPayment = createTimeoutPayment({
    paymentRepository,
    orderPaymentPort,
    paymentGateway,
    eventBus,
  });

  const expireStalePendingOrder = async (orderId: string, userId: string): Promise<boolean> => {
    try {
      const res = await timeoutPayment({
        orderId,
        userId,
        failureCode: 'WEBHOOK_TIMEOUT',
        failureMessage: 'Payment confirmation timed out; transaction marked as failed',
      });
      return res.orderStatus === 'payment_failed';
    } catch {
      return false;
    }
  };

  // 11. Orders, Payments, Returns & Disputes Modules
  const orderRepository = createSupabaseOrderRepository(supabase);
  const refundRepository = createSupabaseRefundRepository(supabase);
  const mockShippingProvider = createMockShippingProvider({
    frontendUrl: config.FRONTEND_URL,
    webhookSecret: config.SHIPPING_WEBHOOK_SECRET,
  });
  const shippingProviderRegistry = createShippingProviderRegistry(
    [mockShippingProvider],
    config.SHIPPING_PROVIDER,
  );
  const shipmentRepository = createSupabaseShipmentRepository(supabase);

  const processOrderRefund = createProcessOrderRefund({
    orderRepository,
    paymentRepository,
    paymentGateway,
    inventoryRepository,
    refundRepository,
    eventBus,
  });

  const refundLifecycle = createRefundLifecycleUseCases({
    orderRepository,
    paymentRepository,
    paymentGateway,
    refundRepository,
    processOrderRefund,
    eventBus,
  });

  const stalePendingPaymentMs = config.INVENTORY_RESERVATION_TTL_SECONDS * 1000;
  const createOrder = createCreateOrder({
    orderRepository,
    eventBus,
    reservationTtlSeconds: config.INVENTORY_RESERVATION_TTL_SECONDS,
    inventoryAlertService,
  });
  const getOrderById = createGetOrderById({
    orderRepository,
    expireStalePendingOrder,
    stalePendingPaymentMs,
  });
  const getOrdersByUser = createGetOrdersByUser({
    orderRepository,
    expireStalePendingOrder,
    stalePendingPaymentMs,
  });
  const cancelOrder = createCancelOrder({
    orderRepository,
    processOrderRefund,
    shipmentRepository,
    eventBus,
  });
  const cancelSellerOrder = createCancelSellerOrder({
    orderRepository,
    processOrderRefund,
    eventBus,
  });
  const getOrderStatus = createGetOrderStatus({ orderRepository });
  const getSellerOrders = createGetSellerOrders({ orderRepository });
  const updateOrderStatus = createUpdateOrderStatus({ orderRepository, eventBus });
  const reorderOrder = createReorderOrder({ orderRepository, cartRepository });
  const documentRepository = createSupabaseDocumentRepository(supabase);
  const documentPdfService = createDocumentPdfService();
  const getOrderInvoice = createGetOrderInvoice({
    orderRepository,
    documentRepository,
    documentPdfService,
  });

  const orderController = createOrderController({
    createOrder,
    getOrderById,
    getOrdersByUser,
    cancelOrder,
    cancelSellerOrder,
    getOrderStatus,
    getSellerOrders,
    updateOrderStatus,
    reorderOrder,
    getOrderInvoice,
  });

  const initiatePayment = createInitiatePayment({
    paymentRepository,
    paymentGateway,
    orderPaymentPort,
  });

  const abortPayment = createAbortPayment({
    paymentRepository,
    orderPaymentPort,
    eventBus,
  });

  const handlePaymentWebhook = createHandlePaymentWebhook({
    paymentRepository,
    paymentGateway,
    orderPaymentPort,
    refundRepository,
    inventoryRepository,
    inventoryAlertService,
    eventBus,
  });

  const paymentController = createPaymentController({
    initiatePayment,
    abortPayment,
    timeoutPayment,
    handlePaymentWebhook,
    processOrderRefund,
    refundLifecycle,
  });

  const returnRepository = createSupabaseReturnRepository(supabase);
  const returnController = createReturnController({
    createReturnRequest: createCreateReturnRequest({
      returnRepository,
      mediaStorage,
      mediaUseCases,
      eventBus,
      defaultReturnWindowDays: config.DEFAULT_RETURN_WINDOW_DAYS,
      maxEvidenceImages: config.MAX_RETURN_EVIDENCE_IMAGES,
    }),
    reviewReturnRequest: createReviewReturnRequest({
      returnRepository,
      eventBus,
    }),
    processReturnStep: createProcessReturnStep({
      returnRepository,
      processOrderRefund,
      refundRepository,
      paymentGateway,
      shipmentRepository,
      shippingProviderRegistry,
      eventBus,
    }),
    getReturns: createGetReturns(returnRepository),
  });

  const disputeRepository = createSupabaseDisputeRepository(supabase);
  const disputeController = createDisputeController({
    createDispute: createCreateDispute({
      disputeRepository,
      mediaStorage,
      eventBus,
    }),
    getDisputes: createGetDisputes(disputeRepository),
    addDisputeMessage: createAddDisputeMessage({
      disputeRepository,
      mediaStorage,
    }),
    resolveDispute: createResolveDispute({
      disputeRepository,
      processOrderRefund,
      eventBus,
    }),
  });

  // 11b. Inventory Module & Reservation Expiry Worker
  const getInventoryOverview = createGetInventoryOverview({ inventoryRepository });
  const getInventoryMovements = createGetInventoryMovements({ inventoryRepository });
  const getActiveReservations = createGetActiveReservations({ inventoryRepository });
  const adjustProductStock = createAdjustProductStock({
    inventoryRepository,
    inventoryAlertService,
    eventBus,
    onOutboxWakeup: triggerNotificationOutboxWakeup,
  });
  const bulkUpdateStock = createBulkUpdateStock({
    inventoryRepository,
    inventoryAlertService,
    onOutboxWakeup: triggerNotificationOutboxWakeup,
  });
  const runInventoryReconciliation = createRunInventoryReconciliation({ inventoryRepository });
  const expireReservations = createExpireReservations({ inventoryRepository });

  const inventoryController = createInventoryController({
    getInventoryOverview,
    getInventoryMovements,
    getActiveReservations,
    adjustProductStock,
    bulkUpdateStock,
    runInventoryReconciliation,
    expireReservations,
  });

  const reservationExpiryWorker = createReservationExpiryWorker({
    inventoryRepository,
    pollIntervalMs: config.INVENTORY_EXPIRY_POLL_MS,
  });

  // 12. Notifications Module (In-App + Socket.IO + Resend HTTPS + Outbox Workers)
  const emailTransport = createResendHttpTransport({
    enabled: config.EMAIL_ENABLED,
    apiKey: config.RESEND_API_KEY,
    fromName: config.EMAIL_FROM_NAME,
    fromAddress: config.EMAIL_FROM_ADDRESS,
  });

  const emailLogRepository = createSupabaseEmailLogRepository(supabase);
  const notificationRepository = createSupabaseNotificationRepository(supabase);
  const preferenceRepository = createSupabaseNotificationPreferenceRepository(supabase);
  const outboxRepository = createSupabaseNotificationOutboxRepository(supabase);
  const notificationDataResolver = createSupabaseNotificationDataResolver(
    supabase,
    config.ADMIN_ALERT_EMAILS,
  );
  const realtimeNotifier = createMutableRealtimeNotifier();

  let resolveEmailAttachments: (payload: Record<string, unknown>) => Promise<any[]> = async () => [];

  const sendNotificationEmail = createSendNotificationEmail({
    emailLogRepository,
    emailTransport,
    defaultMaxAttempts: config.EMAIL_MAX_RETRIES,
    attachmentResolver: (payload) => resolveEmailAttachments(payload),
  });

  const sendNotification = createSendNotification({
    notificationRepository,
    preferenceRepository,
    realtimeNotifier,
    sendNotificationEmail,
  });

  const getEmailLogs = createGetEmailLogs({ emailLogRepository });
  const retryEmailLog = createRetryEmailLog({
    emailLogRepository,
    emailTransport,
    attachmentResolver: (payload) => resolveEmailAttachments(payload),
  });
  const getNotifications = createGetNotifications({ notificationRepository });
  const getUnreadCount = createGetUnreadNotificationCount({ notificationRepository });
  const markAsRead = createMarkNotificationAsRead({
    notificationRepository,
    realtimeNotifier,
  });
  const markAllAsRead = createMarkAllNotificationsAsRead({
    notificationRepository,
    realtimeNotifier,
  });
  const getPreferences = createGetNotificationPreferences({ preferenceRepository });
  const updatePreferences = createUpdateNotificationPreference({ preferenceRepository });
  const publishPlatformAlert = createPublishPlatformAlert({ eventBus });

  const notificationController = createNotificationController({
    getEmailLogs,
    retryEmailLog,
    getNotifications,
    getUnreadCount,
    markAsRead,
    markAllAsRead,
    getPreferences,
    updatePreferences,
    publishPlatformAlert,
  });

  // 13. Shipments Module (Phase 7) using shared mediaStorage (Cloudinary)
  const shipmentController = createShipmentController({
    getCouriers: createGetCouriers(),
    getShippingRates: createGetShippingRates({
      shipmentRepository,
      providerRegistry: shippingProviderRegistry,
    }),
    createShipment: createCreateShipment({
      shipmentRepository,
      providerRegistry: shippingProviderRegistry,
      defaultProvider: config.SHIPPING_PROVIDER,
      maxDeliveryAttempts: config.MAX_DELIVERY_ATTEMPTS,
      eventBus,
    }),
    assignCourier: createAssignCourier({
      shipmentRepository,
      providerRegistry: shippingProviderRegistry,
    }),
    schedulePickup: createSchedulePickup({
      shipmentRepository,
      providerRegistry: shippingProviderRegistry,
      eventBus,
    }),
    getShippingLabel: createGetShippingLabel({ shipmentRepository }),
    trackShipment: createTrackShipment({ shipmentRepository }),
    updateShipmentStatus: createUpdateShipmentStatus({
      shipmentRepository,
      eventBus,
    }),
    recordFailedDelivery: createRecordFailedDelivery({
      shipmentRepository,
      eventBus,
    }),
    confirmDelivery: createConfirmDelivery({
      shipmentRepository,
      mediaStorage,
      eventBus,
    }),
    cancelShipment: createCancelShipment({
      shipmentRepository,
      providerRegistry: shippingProviderRegistry,
    }),
    handleCourierWebhook: createHandleCourierWebhook({
      shipmentRepository,
      providerRegistry: shippingProviderRegistry,
    }),
    listShipments: createListShipments({ shipmentRepository }),
  });

  // 14. Documents & GST Module (Phase 9)
  const documentTokenService = createDocumentTokenService({
    secret: config.DOCUMENT_LINK_SECRET,
    defaultTtlHours: config.DOCUMENT_LINK_TTL_HOURS,
  });
  const platformBillingConfig: PlatformBillingConfig = {
    legalName: config.PLATFORM_LEGAL_NAME,
    gstin: config.PLATFORM_GSTIN || null,
    pan: config.PLATFORM_PAN || null,
    state: config.PLATFORM_STATE,
    stateCode: config.PLATFORM_STATE_CODE,
    registeredAddress: config.PLATFORM_REGISTERED_ADDRESS,
    frontendUrl: config.FRONTEND_URL,
    backendUrl: config.BACKEND_PUBLIC_URL,
    linkTtlHours: config.DOCUMENT_LINK_TTL_HOURS,
  };
  const getSellerShopIdsByOwner = async (ownerId: string): Promise<string[]> => {
    const shops = await shopRepository.findByOwnerId(ownerId);
    return shops.map((s: any) => s.id).filter(Boolean);
  };

  const issueOrderSummary = createIssueOrderSummary({
    documentRepository,
    platformConfig: platformBillingConfig,
  });
  const issueSellerInvoice = createIssueSellerInvoice({
    documentRepository,
    platformConfig: platformBillingConfig,
  });
  const issuePaymentReceipt = createIssuePaymentReceipt({
    documentRepository,
    platformConfig: platformBillingConfig,
  });
  const issueCreditNote = createIssueCreditNote({
    documentRepository,
    platformConfig: platformBillingConfig,
  });
  const listDocuments = createListDocuments({ documentRepository });
  const getDocumentById = createGetDocumentById({
    documentRepository,
    documentTokenService,
    getSellerShopIdsByOwner,
    linkTtlHours: config.DOCUMENT_LINK_TTL_HOURS,
  });
  const getOrderDocuments = createGetOrderDocuments({
    documentRepository,
    documentTokenService,
    getSellerShopIdsByOwner,
    linkTtlHours: config.DOCUMENT_LINK_TTL_HOURS,
  });
  const downloadDocument = createDownloadDocument({
    documentRepository,
    documentPdfService,
    documentTokenService,
    getSellerShopIdsByOwner,
  });
  const resendDocumentEmail = createResendDocumentEmail({
    documentRepository,
    documentTokenService,
    getSellerShopIdsByOwner,
    sendNotificationEmail,
    frontendUrl: config.FRONTEND_URL,
    backendPublicUrl: config.BACKEND_PUBLIC_URL,
    linkTtlHours: config.DOCUMENT_LINK_TTL_HOURS,
    attachPdf: config.DOCUMENT_ATTACH_PDF_EMAIL,
  });
  const getGstSummary = createGetGstSummary({ documentRepository });

  const documentController = createDocumentController({
    listDocuments,
    getDocumentById,
    getOrderDocuments,
    downloadDocument,
    issueSellerInvoice,
    issueOrderSummary,
    resendDocumentEmail,
    getGstSummary,
  });

  const documentEventCoordinator = createDocumentEventCoordinator({
    documentRepository,
    documentPdfService,
    documentTokenService,
    issueOrderSummary,
    issueSellerInvoice,
    issuePaymentReceipt,
    issueCreditNote,
    sendNotificationEmail,
    frontendUrl: config.FRONTEND_URL,
    backendPublicUrl: config.BACKEND_PUBLIC_URL,
    linkTtlHours: config.DOCUMENT_LINK_TTL_HOURS,
    attachPdfInEmail: config.DOCUMENT_ATTACH_PDF_EMAIL,
  });
  resolveEmailAttachments = documentEventCoordinator.createAttachmentResolver();

  const notificationOrchestrator = createNotificationOrchestrator({
    sendNotificationEmail,
    sendNotification,
    outboxRepository,
    dataResolver: notificationDataResolver,
    frontendUrl: config.FRONTEND_URL,
    lowStockThreshold: config.LOW_STOCK_THRESHOLD,
    documentHooks: documentEventCoordinator,
  });
  notificationOrchestrator.registerSubscribers(eventBus);

  const emailRetryWorker = createEmailRetryWorker({
    emailLogRepository,
    emailTransport,
    pollIntervalMs: config.EMAIL_RETRY_POLL_MS,
    attachmentResolver: (payload) => resolveEmailAttachments(payload),
  });

  const notificationWorker = createNotificationWorker({
    outboxRepository,
    processEvent: notificationOrchestrator.processEvent,
    pollIntervalMs: config.NOTIFICATION_OUTBOX_POLL_MS,
  });
  wakeupNotificationWorker = () => {
    queueMicrotask(() => {
      void notificationWorker.runOnce();
    });
  };

  // 13. Phase 10: Reviews & Ratings Module
  const reviewRepository = createSupabaseReviewRepository(supabase);
  const reviewController = createReviewController({
    createProductReview: createCreateProductReview({
      reviewRepository,
      mediaStorage,
      mediaUseCases,
      eventBus,
      maxImages: config.MAX_REVIEW_IMAGES,
    }),
    updateProductReview: createUpdateProductReview({
      reviewRepository,
      mediaStorage,
      mediaUseCases,
      maxImages: config.MAX_REVIEW_IMAGES,
    }),
    deleteProductReview: createDeleteProductReview({
      reviewRepository,
      mediaStorage,
    }),
    getProductReviews: createGetProductReviews(reviewRepository),
    toggleHelpfulVote: createToggleHelpfulVote(reviewRepository),
    checkProductEligibility: createCheckProductReviewEligibility(reviewRepository),
    createShopReview: createCreateShopReview({
      reviewRepository,
      eventBus,
    }),
    updateShopReview: createUpdateShopReview(reviewRepository),
    deleteShopReview: createDeleteShopReview(reviewRepository),
    getShopReviews: createGetShopReviews(reviewRepository),
    reportReview: createReportReview({
      reviewRepository,
      eventBus,
      autoFlagThreshold: config.AUTO_FLAG_REVIEW_REPORT_THRESHOLD,
    }),
    getMyReviews: createGetMyReviews(reviewRepository),
    getSellerReviews: createGetSellerReviews(reviewRepository),
    adminModeration: createAdminReviewModerationUseCases({
      reviewRepository,
      mediaStorage,
      eventBus,
    }),
  });

  // 14. Phase 11: Customer Engagement Module
  const engagementRepository = createSupabaseEngagementRepository(supabase);
  const engagementController = createEngagementController({
    getWishlist: createGetWishlist(engagementRepository),
    getWishlistIds: createGetWishlistIds(engagementRepository),
    addToWishlist: createAddToWishlist(engagementRepository),
    toggleWishlist: createToggleWishlist(engagementRepository),
    updateWishlistPreferences: createUpdateWishlistPreferences(engagementRepository),
    removeFromWishlist: createRemoveFromWishlist(engagementRepository),
    recordProductView: createRecordProductView(engagementRepository),
    getRecentlyViewed: createGetRecentlyViewed(engagementRepository),
    mergeGuestRecentlyViewed: createMergeGuestRecentlyViewed(engagementRepository),
    removeRecentlyViewedItem: createRemoveRecentlyViewedItem(engagementRepository),
    clearRecentlyViewed: createClearRecentlyViewed(engagementRepository),
    hydrateGuestRecentlyViewed: createHydrateGuestRecentlyViewed(engagementRepository),
    subscribeProductAlert: createSubscribeProductAlert(engagementRepository),
    unsubscribeProductAlert: createUnsubscribeProductAlert(engagementRepository),
    getMyProductAlerts: createGetMyProductAlerts(engagementRepository),
    getProductAlertStatus: createGetProductAlertStatus(engagementRepository),
    getRelatedProducts: createGetRelatedProducts(engagementRepository),
    getFrequentlyBoughtTogether: createGetFrequentlyBoughtTogether(engagementRepository),
    getProductRecommendations: createGetProductRecommendations(engagementRepository),
  });

  // 14B. Phase 14: Search, Discovery & Marketplace Experience Module
  const searchEngine = createPostgresSearchEngineAdapter(supabase);
  const searchHistoryRepository = createSupabaseSearchHistoryRepository(supabase);
  const searchController = createSearchController({
    searchProducts: createSearchProducts({
      searchEngine,
      historyRepository: searchHistoryRepository,
      enrichProductsWithOffers,
    }),
    getSearchSuggestions: createGetSearchSuggestions(searchEngine),
    getSearchFacets: createGetSearchFacets(searchEngine),
    getTrendingSearches: createGetTrendingSearches(searchEngine),
    getSearchHistory: createGetSearchHistory(searchHistoryRepository),
    recordSearchQuery: createRecordSearchQuery(searchHistoryRepository),
    mergeGuestSearchHistory: createMergeGuestSearchHistory(searchHistoryRepository),
    deleteSearchHistoryItem: createDeleteSearchHistoryItem(searchHistoryRepository),
    clearSearchHistory: createClearSearchHistory(searchHistoryRepository),
    recordSearchClick: createRecordSearchClick(searchHistoryRepository),
    getSearchAnalyticsSummary: createGetSearchAnalyticsSummary(searchHistoryRepository),
  });

  // 15. Phase 12: Seller & Admin Financial Management Module
  const financeRepository = createSupabaseFinanceRepository(supabase);
  const payoutGateway = createManualPayoutGatewayAdapter();
  const financeController = createFinanceController({
    sellerFinanceOverview: createGetSellerFinanceOverview({ financeRepository }),
    payoutAccounts: createManageSellerPayoutAccounts({ financeRepository }),
    requestSellerSettlement: createRequestSellerSettlement({ financeRepository, eventBus }),
    cancelSellerSettlement: createCancelSellerSettlement({ financeRepository }),
    adminSettlements: createAdminSettlementUseCases({
      financeRepository,
      payoutGateway,
      eventBus,
    }),
    adminPlatformEarnings: createAdminPlatformEarningsUseCases({ financeRepository }),
  });

  // 16. Phase 13: Admin Marketplace Management Module
  const adminRepository = createSupabaseAdminRepository(supabase);
  const getDashboardStats = createGetDashboardStats({
    countUsers,
    countProducts,
    countShops,
    countWholesalers,
  });
  const adminMarketplaceUseCases = createAdminMarketplaceUseCases({
    adminRepository,
    userRepository,
    shopRepository,
    productRepository,
    orderRepository,
    paymentRepository,
    outboxRepository,
    notificationOrchestrator,
    eventBus,
    passwordHasher,
  });
  const adminController = createAdminController({
    getDashboardStats,
    getAllUsersWithProfiles,
    getPaginatedProductsForAdmin,
    getAllShops,
    marketplace: adminMarketplaceUseCases,
  });

  // 17. Phase 15: Content Management System (CMS) Module
  const cmsRepository = createSupabaseCmsRepository(supabase);
  const cmsUseCases = createCmsUseCases({
    cmsRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName: config.CLOUDINARY_CLOUD_NAME,
    cache: memoryCache,
    onAudit: async (entry) => {
      await adminRepository.recordAuditLog?.({
        actorId: entry.actorId ?? null,
        module: 'cms',
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        previousState: entry.previousState ?? null,
        newState: entry.newState ?? null,
      });
    },
  });
  const cmsController = createCmsController(cmsUseCases);

  // 18. Phase 16: Customer Support & Communication Module
  const supportRepository = createSupabaseSupportRepository(supabase);
  const supportReferenceValidator = createSupabaseSupportReferenceValidator(supabase);
  const smsTransport =
    config.SMS_PROVIDER === 'twilio'
      ? createTwilioSmsTransport({
          enabled: config.SMS_ENABLED,
          accountSid: config.TWILIO_ACCOUNT_SID,
          authToken: config.TWILIO_AUTH_TOKEN,
          fromNumber: config.TWILIO_FROM_NUMBER,
        })
      : createMockSmsTransport(config.SMS_ENABLED);
  const whatsAppTransport = createNoopWhatsAppTransport(config.WHATSAPP_ENABLED);
  const supportCommDispatcher = createSupportCommunicationDispatcher({
    repository: supportRepository,
    smsTransport,
    whatsAppTransport,
  });

  const supportController = createSupportController({
    createSupportTicket: createCreateSupportTicket({
      repository: supportRepository,
      referenceValidator: supportReferenceValidator,
      eventBus,
      onTicketCreated: async (ticket) => {
        await supportRepository
          .logCommunicationDelivery({
            ticketId: ticket.id,
            userId: ticket.userId,
            channel: 'email',
            recipient: ticket.contactEmail,
            templateKey: 'support/ticket-created',
            status: config.EMAIL_ENABLED ? 'sent' : 'skipped_disabled',
          })
          .catch(() => undefined);
        await supportCommDispatcher.dispatchOptionalChannels({
          ticketId: ticket.id,
          userId: ticket.userId,
          phone: ticket.contactPhone,
          templateKey: 'support/ticket-created',
          smsBody: `Deeda-Mart Support: Ticket #${ticket.ticketNumber} received. We'll respond shortly.`,
        });
      },
    }),
    getCustomerTickets: createGetCustomerTickets(supportRepository),
    getTicketDetail: createGetTicketDetail(supportRepository),
    getGuestTicketByNumber: createGetGuestTicketByNumber(supportRepository),
    addTicketMessage: createAddTicketMessage({
      repository: supportRepository,
      eventBus,
      onPublicReply: async ({ ticketId, recipientEmail, recipientPhone, recipientUserId }) => {
        await supportRepository
          .logCommunicationDelivery({
            ticketId,
            userId: recipientUserId,
            channel: 'email',
            recipient: recipientEmail,
            templateKey: 'support/ticket-reply',
            status: config.EMAIL_ENABLED ? 'sent' : 'skipped_disabled',
          })
          .catch(() => undefined);
        await supportCommDispatcher.dispatchOptionalChannels({
          ticketId,
          userId: recipientUserId,
          phone: recipientPhone,
          templateKey: 'support/ticket-reply',
          smsBody: `Deeda-Mart Support: You have a new reply on your support ticket.`,
        });
      },
    }),
    listAdminSupportTickets: createListAdminSupportTickets(supportRepository),
    getAdminSupportDashboard: createGetAdminSupportDashboard(supportRepository),
    assignSupportTicket: createAssignSupportTicket({ repository: supportRepository, eventBus }),
    updateTicketStatus: createUpdateTicketStatus({ repository: supportRepository, eventBus }),
    updateTicketPriority: createUpdateTicketPriority(supportRepository),
    escalateSupportTicket: createEscalateSupportTicket({ repository: supportRepository, eventBus }),
    resolveSupportTicket: createResolveSupportTicket({
      repository: supportRepository,
      eventBus,
    }),
    getCustomerCommunicationHistory: createGetCustomerCommunicationHistory(supportRepository),
  });

  const initRealtime = (httpServer: HttpServer): SocketIONotificationGateway => {
    const gateway = createSocketIONotificationGateway({
      httpServer,
      frontendUrl: config.FRONTEND_URL,
      corsOrigin: createCorsOriginValidator({
        allowedOrigins: config.CORS_ORIGINS,
        allowVercelPreviewOrigins: config.ALLOW_VERCEL_PREVIEW_ORIGINS,
      }),
      tokenPort: tokenService,
    });
    realtimeNotifier.attach(gateway);
    return gateway;
  };

  return {
    authController,
    userController,
    productController,
    shopController,
    wholesalerController,
    adminController,
    adminRepository,
    catalogController,
    catalogRepository,
    addressController,
    checkoutController,
    orderController,
    paymentController,
    inventoryController,
    notificationController,
    shipmentController,
    returnController,
    disputeController,
    documentController,
    documentRepository,
    reviewController,
    reviewRepository,
    engagementController,
    engagementRepository,
    searchController,
    searchEngine,
    searchHistoryRepository,
    couponController,
    couponRepository,
    promotionController,
    promotionRepository,
    loyaltyController,
    loyaltyRepository,
    financeController,
    financeRepository,
    mediaStorage,
    mediaAssetRepository,
    mediaUseCases,
    mediaController,
    cmsRepository,
    cmsUseCases,
    cmsController,
    supportRepository,
    supportController,
    shipmentRepository,
    returnRepository,
    disputeRepository,
    refundRepository,
    emailTransport,
    emailRetryWorker,
    notificationWorker,
    reservationExpiryWorker,
    initRealtime,
    cartRepository,
    cartProductStockPort,
    authenticate: verifyToken as unknown as RequestHandler,
    allowRoles: allowRoles as unknown as (...roles: string[]) => RequestHandler,
    addressRepository,
    orderRepository,
    paymentRepository,
    inventoryRepository,
  };
};

export const container = createContainer();
