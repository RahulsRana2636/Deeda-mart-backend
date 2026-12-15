import { ValidationError } from '../../../../shared/errors/DomainErrors.js';
import {
  extractStateCodeFromGstin,
  isValidGstin,
  isValidPan,
  resolveIndianState,
} from '../../../documents/domain/services/IndianGstRegistry.js';

export type ShopGstRegistrationType = 'regular' | 'composition' | 'unregistered';
export type ShopVerificationStatus = 'pending' | 'under_review' | 'verified' | 'rejected' | 'suspended';

export const MAX_SHOP_GALLERY_IMAGES = 12;

export interface ShopGalleryImage {
  id: string;
  shopId: string;
  mediaAssetId?: string | null;
  imageUrl: string;
  publicId?: string | null;
  altText?: string | null;
  caption?: string | null;
  sortOrder: number;
  width?: number | null;
  height?: number | null;
  format?: string | null;
  bytes?: number | null;
  createdAt?: string;
}

export interface ShopKycDocument {
  type: string;
  label: string;
  url: string;
  uploadedAt?: string;
}

export interface Shop {
  id?: string;
  name: string;
  legalName?: string;
  gstin?: string;
  gstRegistrationType?: ShopGstRegistrationType;
  pan?: string;
  state?: string;
  stateCode?: string;
  registeredAddress?: string;
  pincode?: string;
  signatureUrl?: string;
  location?: string;
  category?: string;
  categoryId?: string | null;
  logoUrl?: string | null;
  logo_url?: string | null;
  logoPublicId?: string | null;
  logoAltText?: string | null;
  bannerUrl?: string;
  banner_url?: string;
  bannerPublicId?: string | null;
  bannerAltText?: string | null;
  galleryImages?: ShopGalleryImage[];
  ownerId: string;
  owner_id?: string;
  commissionRateBps?: number;
  commission_rate_bps?: number;
  verificationStatus?: ShopVerificationStatus;
  verificationNotes?: string | null;
  rejectionReason?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: Date | null;
  kycDocuments?: ShopKycDocument[];
  isActive?: boolean;
  is_active?: boolean;
  createdAt?: Date;
}

export const validateShopInput = (shop: {
  name?: string;
  owner_id?: string;
  gstin?: string | null;
  gst_registration_type?: string | null;
  pan?: string | null;
  state?: string | null;
  state_code?: string | null;
}): { normalizedGstin?: string | null; normalizedPan?: string | null; resolvedStateCode?: string | null } => {
  if (shop.name !== undefined && (!shop.name || shop.name.trim() === '')) {
    throw new ValidationError('Shop name is required');
  }

  const regType = shop.gst_registration_type;
  if (regType !== undefined && regType !== null && !['regular', 'composition', 'unregistered'].includes(regType)) {
    throw new ValidationError('gst_registration_type must be regular, composition, or unregistered');
  }

  let normalizedGstin: string | null | undefined = undefined;
  if (shop.gstin !== undefined) {
    const trimmed = shop.gstin?.trim().toUpperCase() || '';
    if (trimmed) {
      if (!isValidGstin(trimmed)) {
        throw new ValidationError('Invalid 15-character Indian GSTIN format');
      }
      normalizedGstin = trimmed;
    } else {
      normalizedGstin = null;
    }
  }

  if ((regType === 'regular' || regType === 'composition') && shop.gstin !== undefined && !normalizedGstin) {
    throw new ValidationError(`GSTIN is required when GST registration type is '${regType}'`);
  }

  let normalizedPan: string | null | undefined = undefined;
  if (shop.pan !== undefined) {
    const trimmedPan = shop.pan?.trim().toUpperCase() || '';
    if (trimmedPan) {
      if (!isValidPan(trimmedPan)) {
        throw new ValidationError('Invalid 10-character PAN format');
      }
      normalizedPan = trimmedPan;
    } else {
      normalizedPan = null;
    }
  }

  const fromGstin = normalizedGstin ? extractStateCodeFromGstin(normalizedGstin) : null;
  const fromState = shop.state ? resolveIndianState(shop.state)?.code : null;
  const fromCode = shop.state_code ? resolveIndianState(shop.state_code)?.code : null;
  const resolvedStateCode = fromGstin || fromCode || fromState || undefined;

  return { normalizedGstin, normalizedPan, resolvedStateCode };
};
