import { logger } from '../../shared/logger/Logger.js';

export interface IEvent<TPayload = unknown> {
  eventName: string;
  occurredOn: Date;
  payload: TPayload;
}

export type EventHandler<T extends IEvent<any> = IEvent<any>> = (event: T) => Promise<void> | void;

export interface IEventBus {
  publish<T extends IEvent<any>>(event: T): Promise<void>;
  publishAsync<T extends IEvent<any>>(event: T): void;
  subscribe<T extends IEvent<any>>(eventName: string, handler: EventHandler<T>): () => void;
}

export const createEventBus = (): IEventBus => {
  const handlers = new Map<string, EventHandler<any>[]>();

  const publish = async <T extends IEvent<any>>(event: T): Promise<void> => {
    const list = handlers.get(event.eventName) || [];
    if (list.length === 0) return;

    const results = await Promise.allSettled(
      list.map(async (fn) => {
        await fn(event);
      }),
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        logger.error(`EventBus handler failed for event "${event.eventName}"`, result.reason);
      }
    }
  };

  return {
    publish,

    publishAsync<T extends IEvent<any>>(event: T): void {
      queueMicrotask(() => {
        void publish(event).catch((err) => {
          logger.error(`EventBus async dispatch failed for "${event.eventName}"`, err);
        });
      });
    },

    subscribe<T extends IEvent<any>>(eventName: string, handler: EventHandler<T>): () => void {
      const list = handlers.get(eventName) || [];
      list.push(handler);
      handlers.set(eventName, list);

      return () => {
        const current = handlers.get(eventName) || [];
        handlers.set(
          eventName,
          current.filter((h) => h !== handler),
        );
      };
    },
  };
};

export const eventBus = createEventBus();
