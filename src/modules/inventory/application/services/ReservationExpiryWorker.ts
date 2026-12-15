import type { InventoryRepository } from '../ports/InventoryRepository.js';
import { logger } from '../../../../shared/logger/Logger.js';

export interface ReservationExpiryWorkerDependencies {
  inventoryRepository: InventoryRepository;
  pollIntervalMs?: number;
  batchSize?: number;
}

export interface ReservationExpiryWorker {
  start(): void;
  stop(): void;
  runOnce(): Promise<number>;
}

/**
 * Background worker that releases expired checkout inventory reservations
 * and closes stale unpaid pending_payment orders.
 */
export const createReservationExpiryWorker = ({
  inventoryRepository,
  pollIntervalMs = 30_000,
  batchSize = 100,
}: ReservationExpiryWorkerDependencies): ReservationExpiryWorker => {
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  const runOnce = async (): Promise<number> => {
    if (running) return 0;
    running = true;

    try {
      const result = await inventoryRepository.expireReservationsAtomically(batchSize);
      if (result.expiredReservations > 0) {
        logger.info('ReservationExpiryWorker expired checkout reservations', {
          expiredReservations: result.expiredReservations,
          expiredOrderCount: result.expiredOrderIds.length,
        });
      }
      return result.expiredReservations;
    } catch (err) {
      logger.error('ReservationExpiryWorker cycle failed', err);
      return 0;
    } finally {
      running = false;
    }
  };

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void runOnce();
      }, pollIntervalMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      logger.info('ReservationExpiryWorker started', { pollIntervalMs, batchSize });
    },

    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },

    runOnce,
  };
};
