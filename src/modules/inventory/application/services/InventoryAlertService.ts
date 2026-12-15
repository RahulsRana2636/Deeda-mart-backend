import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type { InventoryRepository } from '../ports/InventoryRepository.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';

export interface InventoryAlertServiceDependencies {
  inventoryRepository: InventoryRepository;
  eventBus?: IEventBus;
  defaultLowStockThreshold?: number;
  cooldownMs?: number;
}

export interface InventoryAlertService {
  evaluateProductsAndNotify(productIds: string[], options?: { ignoreCooldown?: boolean }): Promise<void>;
  evaluateOrderProductsAndNotify(orderId: string): Promise<void>;
}

export const createInventoryAlertService = ({
  inventoryRepository,
  eventBus,
  defaultLowStockThreshold = 5,
  cooldownMs = 15 * 60 * 1000,
}: InventoryAlertServiceDependencies): InventoryAlertService => {
  const evaluateProductsAndNotify = async (
    productIds: string[],
    options?: { ignoreCooldown?: boolean },
  ): Promise<void> => {
    if (!eventBus || productIds.length === 0) return;

    const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    const snapshots = await inventoryRepository.getProductStockSnapshotsByIds(uniqueIds);
    const now = Date.now();
    const alertedProductIds: string[] = [];

    for (const snap of snapshots) {
      if (!snap.trackInventory || !snap.ownerId) continue;

      const threshold = snap.lowStockThreshold ?? defaultLowStockThreshold;
      if (snap.availableQuantity > threshold) continue;

      const lastAlertMs = snap.lastLowStockAlertAt ? Date.parse(snap.lastLowStockAlertAt) : 0;
      const withinCooldown =
        !options?.ignoreCooldown &&
        lastAlertMs > 0 &&
        now - lastAlertMs < cooldownMs &&
        snap.availableQuantity > 0;

      if (withinCooldown) continue;

      eventBus.publishAsync(
        createDomainEvent(NOTIFICATION_EVENTS.LOW_STOCK, {
          productId: snap.id,
          productName: snap.name,
          quantity: snap.availableQuantity,
          threshold,
          ownerId: snap.ownerId,
          shopId: snap.shopId ?? null,
        }),
      );

      alertedProductIds.push(snap.id);
    }

    if (alertedProductIds.length > 0) {
      await inventoryRepository.markLowStockAlertSent(alertedProductIds).catch(() => {});
    }
  };

  return {
    evaluateProductsAndNotify,

    async evaluateOrderProductsAndNotify(orderId: string): Promise<void> {
      if (!eventBus || !orderId) return;
      const productIds = await inventoryRepository.getOrderProductIds(orderId);
      await evaluateProductsAndNotify(productIds);
    },
  };
};
