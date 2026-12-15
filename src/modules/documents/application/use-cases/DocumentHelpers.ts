import type { DocumentPartySnapshot } from '../../domain/entities/Document.js';
import type { DocumentOrderContext } from '../ports/DocumentRepository.js';
import type { PlatformBillingConfig } from '../dto/DocumentDTO.js';

export function buildAddressLines(addr?: Record<string, any> | null): string[] {
  if (!addr) return [];
  const lines: string[] = [];
  if (addr.houseBuilding) lines.push(String(addr.houseBuilding));
  if (addr.street) lines.push(String(addr.street));
  const loc = [addr.locality, addr.landmark, addr.village].filter(Boolean).join(', ');
  if (loc) lines.push(loc);
  const cityState = [
    addr.city,
    addr.district,
    addr.state ? `${addr.state}${addr.postalCode ? ` - ${addr.postalCode}` : ''}` : addr.postalCode,
  ]
    .filter(Boolean)
    .join(', ');
  if (cityState) lines.push(cityState);
  if (addr.country) lines.push(String(addr.country));
  return lines;
}

export function buildCustomerParty(order: DocumentOrderContext): DocumentPartySnapshot {
  const addr = order.shippingAddressSnapshot || {};
  return {
    name: order.buyerBusinessName || addr.recipientName || order.customerName || 'Customer',
    legalName: order.buyerBusinessName || null,
    gstin: order.buyerGstin || null,
    state: order.placeOfSupplyState || addr.state || null,
    stateCode: order.placeOfSupplyCode || null,
    addressLines: buildAddressLines(addr),
    phone: addr.phone || order.customerPhone || null,
    email: order.customerEmail || null,
  };
}

export function buildPlatformParty(platform: PlatformBillingConfig): DocumentPartySnapshot {
  return {
    name: platform.legalName,
    legalName: platform.legalName,
    gstin: platform.gstin || null,
    pan: platform.pan || null,
    state: platform.state,
    stateCode: platform.stateCode,
    addressLines: platform.registeredAddress ? [platform.registeredAddress] : [],
  };
}

export function buildPlatformSnapshotMeta(platform: PlatformBillingConfig) {
  return {
    legalName: platform.legalName,
    gstin: platform.gstin || null,
    pan: platform.pan || null,
    address: platform.registeredAddress || null,
    state: platform.state || null,
    stateCode: platform.stateCode || null,
  };
}

export function formatVariantLabel(selectedVariant?: Record<string, unknown> | null): string | null {
  if (!selectedVariant) return null;
  const entries = Object.entries(selectedVariant).filter(
    ([, v]) => v !== undefined && v !== null && String(v).trim() !== '' && !(Array.isArray(v) && v.length === 0),
  );
  if (entries.length === 0) return null;
  return entries.map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join(', ');
}
