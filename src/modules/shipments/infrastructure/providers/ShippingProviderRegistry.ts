import type { ShippingProviderPort } from '../../application/ports/ShippingProviderPort.js';
import { NotFoundError } from '../../../../shared/errors/DomainErrors.js';

export interface ShippingProviderRegistry {
  get(providerCode?: string): ShippingProviderPort;
  listProviderCodes(): string[];
}

export const createShippingProviderRegistry = (
  providers: ShippingProviderPort[],
  defaultProviderCode = 'mock',
): ShippingProviderRegistry => {
  const map = new Map<string, ShippingProviderPort>();
  for (const p of providers) {
    map.set(p.providerCode.toLowerCase(), p);
  }

  return {
    get(providerCode?: string): ShippingProviderPort {
      const key = (providerCode || defaultProviderCode).trim().toLowerCase();
      const found = map.get(key);
      if (!found) {
        throw new NotFoundError(`Shipping provider "${key}" is not registered.`);
      }
      return found;
    },

    listProviderCodes(): string[] {
      return Array.from(map.keys());
    },
  };
};
