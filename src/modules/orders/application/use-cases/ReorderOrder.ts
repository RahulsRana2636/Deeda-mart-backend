import type { OrderRepository, ReorderProductSnapshot } from '../ports/OrderRepository.js';
import type { CartRepository } from '../../../cart/application/ports/CartRepository.js';
import type {
  ReorderOrderInputDTO,
  ReorderOrderOutputDTO,
  ReorderAddedItemDTO,
  ReorderAdjustedItemDTO,
  ReorderSkippedItemDTO,
} from '../dto/ReorderOrderDTO.js';
import {
  ValidationError,
  UnauthorizedError,
  NotFoundError,
  ForbiddenError,
} from '../../../../shared/errors/DomainErrors.js';

export interface ReorderOrderDependencies {
  orderRepository: OrderRepository;
  cartRepository: CartRepository;
}

export type ReorderOrderUseCase = (input: ReorderOrderInputDTO) => Promise<ReorderOrderOutputDTO>;

/**
 * Validates product availability & current inventory for every line item in a past order
 * and adds eligible quantities to the authenticated customer's active cart.
 */
export const createReorderOrder = ({
  orderRepository,
  cartRepository,
}: ReorderOrderDependencies): ReorderOrderUseCase => {
  return async (input: ReorderOrderInputDTO): Promise<ReorderOrderOutputDTO> => {
    if (!input.userId || input.userId.trim() === '') {
      throw new UnauthorizedError('Authentication required to reorder items');
    }

    if (!input.orderId || input.orderId.trim() === '') {
      throw new ValidationError('Order ID is required');
    }

    const userId = input.userId.trim();
    const userRole = input.userRole || 'user';
    const trimmedOrderId = input.orderId.trim();

    const order = await orderRepository.findById(trimmedOrderId);
    if (!order) {
      throw new NotFoundError(`Order with ID ${trimmedOrderId} not found`);
    }

    if (userRole !== 'admin' && (order as any).userId && (order as any).userId !== userId) {
      throw new ForbiddenError('Access denied: You can only reorder your own orders');
    }

    const rawItems = (order.sellerOrders || []).flatMap((so) => so.items || []);
    if (rawItems.length === 0) {
      throw new ValidationError('This order has no items available to reorder');
    }

    const addedItems: ReorderAddedItemDTO[] = [];
    const adjustedItems: ReorderAdjustedItemDTO[] = [];
    const skippedItems: ReorderSkippedItemDTO[] = [];

    // Aggregate requested quantities per valid productId so duplicate SKUs across packages cap cleanly
    const requestedByProduct = new Map<string, { productName: string; quantity: number }>();
    for (const item of rawItems) {
      if (!item.productId) {
        skippedItems.push({
          productId: null,
          productName: item.productName,
          requestedQuantity: item.quantity,
          reason: 'PRODUCT_REMOVED',
        });
        continue;
      }

      const existingReq = requestedByProduct.get(item.productId);
      if (existingReq) {
        existingReq.quantity += item.quantity;
      } else {
        requestedByProduct.set(item.productId, {
          productName: item.productName,
          quantity: item.quantity,
        });
      }
    }

    const productIds = Array.from(requestedByProduct.keys());
    const productSnapshots: ReorderProductSnapshot[] =
      productIds.length > 0 && orderRepository.findReorderProductsByIds
        ? await orderRepository.findReorderProductsByIds(productIds)
        : [];
    const productMap = new Map(productSnapshots.map((p) => [p.id, p]));

    let existingCart = await cartRepository.getCartWithItems(userId);
    let cartId = existingCart?.id || null;
    const cartQtyByProduct = new Map<string, number>();
    for (const cartItem of existingCart?.items || []) {
      cartQtyByProduct.set(cartItem.product_id, cartItem.quantity);
    }

    let totalAddedQuantity = 0;

    for (const [productId, req] of requestedByProduct.entries()) {
      const snapshot = productMap.get(productId);
      if (!snapshot) {
        skippedItems.push({
          productId,
          productName: req.productName,
          requestedQuantity: req.quantity,
          reason: 'PRODUCT_REMOVED',
        });
        continue;
      }

      if (snapshot.availability !== 'In Stock') {
        skippedItems.push({
          productId,
          productName: snapshot.name || req.productName,
          requestedQuantity: req.quantity,
          reason: 'UNAVAILABLE',
        });
        continue;
      }

      if (snapshot.quantity <= 0) {
        skippedItems.push({
          productId,
          productName: snapshot.name || req.productName,
          requestedQuantity: req.quantity,
          reason: 'OUT_OF_STOCK',
        });
        continue;
      }

      const existingInCart = cartQtyByProduct.get(productId) || 0;
      const maxAddable = Math.max(0, snapshot.quantity - existingInCart);
      if (maxAddable <= 0) {
        skippedItems.push({
          productId,
          productName: snapshot.name || req.productName,
          requestedQuantity: req.quantity,
          reason: 'MAX_STOCK_ALREADY_IN_CART',
        });
        continue;
      }

      const addQuantity = Math.min(req.quantity, maxAddable);
      if (!cartId) {
        const createdCart = await cartRepository.create(userId);
        cartId = createdCart.id;
      }

      await cartRepository.addItem(cartId, productId, addQuantity);
      cartQtyByProduct.set(productId, existingInCart + addQuantity);
      totalAddedQuantity += addQuantity;

      addedItems.push({
        productId,
        productName: snapshot.name || req.productName,
        requestedQuantity: req.quantity,
        addedQuantity: addQuantity,
      });

      if (addQuantity < req.quantity) {
        adjustedItems.push({
          productId,
          productName: snapshot.name || req.productName,
          requestedQuantity: req.quantity,
          addedQuantity: addQuantity,
          availableStock: snapshot.quantity,
        });
      }
    }

    const message =
      addedItems.length === 0
        ? 'None of the items from this order are currently available to add to your cart.'
        : skippedItems.length > 0 || adjustedItems.length > 0
          ? 'Available items from this order were added to your cart with stock adjustments.'
          : 'All items from this order were added to your cart.';

    return {
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      addedItems,
      adjustedItems,
      skippedItems,
      totalAddedQuantity,
      message,
    };
  };
};
