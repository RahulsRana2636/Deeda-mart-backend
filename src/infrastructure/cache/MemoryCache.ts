export interface ICacheService {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export const createMemoryCache = (): ICacheService => {
  const cache = new Map<string, { value: unknown; expiresAt?: number }>();

  return {
    async get<T>(key: string): Promise<T | null> {
      const item = cache.get(key);
      if (!item) return null;
      if (item.expiresAt && Date.now() > item.expiresAt) {
        cache.delete(key);
        return null;
      }
      return item.value as T;
    },

    async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
      const expiresAt = ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined;
      cache.set(key, { value, expiresAt });
    },

    async delete(key: string): Promise<void> {
      cache.delete(key);
    },
  };
};

export const memoryCache = createMemoryCache();
