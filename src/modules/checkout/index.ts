export { createCheckoutRouter } from "./presentation/http/routes/checkout.routes.js";
export {
  createCheckoutController,
  type CheckoutController,
} from "./presentation/http/controllers/CheckoutController.js";
export { validateCheckoutPreview } from "./presentation/http/middlewares/checkoutValidation.js";

export { createPreviewCheckout } from "./application/use-cases/CreateCheckout.js";

export {
  createCheckoutCartAdapter,
  createCheckoutProductAdapter,
  createCheckoutAddressAdapter,
  createCheckoutCouponAdapter,
  createCheckoutPromotionAdapter,
  createCheckoutLoyaltyAdapter,
} from "./infrastructure/adapters/CheckoutAdapters.js";

export type {
  CheckoutCartPort,
  CheckoutProductPort,
  CheckoutAddressPort,
  CheckoutCouponPort,
  CheckoutPromotionPort,
  CheckoutLoyaltyPort,
  CheckoutCartItem,
  CheckoutProduct,
} from "./application/ports/CheckoutRepository.js";

export type {
  CheckoutSummary,
  CheckoutAddress,
  CheckoutPreview,
} from "./domain/entities/Checkout.js";
export type { CheckoutItem } from "./domain/entities/CheckoutItem.js";

export type {
  CheckoutPreviewRequestDTO,
  CheckoutPreviewResponseDTO,
} from "./application/dto/CheckoutDTO.js";
