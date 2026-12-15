import crypto from 'node:crypto';
import type { GstRegistrationType, ProductTaxCategory } from '../entities/Document.js';
import { resolveIndianState } from './IndianGstRegistry.js';

export const roundMoney = (val: number): number =>
  Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

export interface LineGstInput {
  netLineAmount: number;
  gstRate: number;
  isTaxInclusive?: boolean;
  taxCategory?: ProductTaxCategory;
  sellerRegistrationType?: GstRegistrationType;
  isInterState: boolean;
}

export interface LineGstBreakdown {
  effectiveGstRate: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  lineTotal: number;
}

/**
 * Computes exact paise-balanced GST breakdown for a single invoice or credit note line.
 * Invariant: taxableAmount + cgstAmount + sgstAmount + igstAmount === lineTotal
 */
export function computeLineGstBreakdown(input: LineGstInput): LineGstBreakdown {
  const netAmount = roundMoney(Math.max(0, input.netLineAmount));
  const regType = input.sellerRegistrationType || 'unregistered';
  const taxCategory = input.taxCategory || 'taxable';
  const isTaxInclusive = input.isTaxInclusive !== false;

  const isTaxableSupply =
    regType === 'regular' && taxCategory === 'taxable' && Number(input.gstRate || 0) > 0;

  if (!isTaxableSupply) {
    return {
      effectiveGstRate: 0,
      taxableAmount: netAmount,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      totalTaxAmount: 0,
      lineTotal: netAmount,
    };
  }

  const rate = Number(input.gstRate);
  let taxableAmount: number;
  let totalTaxAmount: number;
  let lineTotal: number;

  if (isTaxInclusive) {
    lineTotal = netAmount;
    taxableAmount = roundMoney(netAmount / (1 + rate / 100));
    totalTaxAmount = roundMoney(lineTotal - taxableAmount);
  } else {
    taxableAmount = netAmount;
    totalTaxAmount = roundMoney((taxableAmount * rate) / 100);
    lineTotal = roundMoney(taxableAmount + totalTaxAmount);
  }

  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (input.isInterState) {
    igstAmount = totalTaxAmount;
  } else {
    cgstAmount = roundMoney(totalTaxAmount / 2);
    sgstAmount = roundMoney(totalTaxAmount - cgstAmount);
  }

  return {
    effectiveGstRate: rate,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalTaxAmount,
    lineTotal,
  };
}

export function resolveSupplyTaxContext(params: {
  sellerStateCode?: string | null;
  sellerState?: string | null;
  placeOfSupplyState?: string | null;
  placeOfSupplyCode?: string | null;
  sellerRegistrationType?: GstRegistrationType | null;
}): {
  sellerStateCode: string | null;
  posState: string | null;
  posStateCode: string | null;
  isInterState: boolean;
  isUtgst: boolean;
  isGstApplicable: boolean;
} {
  const sellerResolved =
    resolveIndianState(params.sellerStateCode) || resolveIndianState(params.sellerState);
  const posResolved =
    resolveIndianState(params.placeOfSupplyCode) || resolveIndianState(params.placeOfSupplyState);

  const sellerStateCode = sellerResolved?.code || params.sellerStateCode || null;
  const posStateCode = posResolved?.code || params.placeOfSupplyCode || null;
  const posState = posResolved?.name || params.placeOfSupplyState || null;

  const isInterState = Boolean(
    sellerStateCode && posStateCode && sellerStateCode !== posStateCode,
  );
  const isUtgst = Boolean(
    !isInterState && posResolved?.isUtWithoutLegislature,
  );
  const isGstApplicable = (params.sellerRegistrationType || 'unregistered') === 'regular';

  return {
    sellerStateCode,
    posState,
    posStateCode,
    isInterState,
    isUtgst,
    isGstApplicable,
  };
}

/**
 * Computes Section 52 e-commerce TCS summary (0.5% on net taxable supplies).
 */
export function computeSection52Tcs(params: {
  taxableValue: number;
  isInterState: boolean;
  isSellerRegularGst: boolean;
}): {
  netTaxableValue: number;
  tcsRatePercent: number;
  tcsCgst: number;
  tcsSgst: number;
  tcsIgst: number;
  tcsTotal: number;
} | null {
  if (!params.isSellerRegularGst || params.taxableValue <= 0) return null;
  const netTaxableValue = roundMoney(params.taxableValue);
  const tcsRatePercent = 0.5;
  const tcsTotal = roundMoney((netTaxableValue * tcsRatePercent) / 100);

  if (params.isInterState) {
    return {
      netTaxableValue,
      tcsRatePercent,
      tcsCgst: 0,
      tcsSgst: 0,
      tcsIgst: tcsTotal,
      tcsTotal,
    };
  }

  const tcsCgst = roundMoney(tcsTotal / 2);
  const tcsSgst = roundMoney(tcsTotal - tcsCgst);
  return {
    netTaxableValue,
    tcsRatePercent,
    tcsCgst,
    tcsSgst,
    tcsIgst: 0,
    tcsTotal,
  };
}

export function computeSnapshotContentHash(snapshot: unknown): string {
  const canonical = JSON.stringify(snapshot);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return `${TENS[ten]}${one ? ` ${ONES[one]}` : ''}`;
}

function integerToIndianWords(num: number): string {
  if (num === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(num / 10000000);
  const lakh = Math.floor((num % 10000000) / 100000);
  const thousand = Math.floor((num % 100000) / 1000);
  const hundred = Math.floor((num % 1000) / 100);
  const rest = num % 100;

  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));

  return parts.join(' ').trim();
}

export function formatInrAmountInWords(amount: number): string {
  const safe = roundMoney(Math.max(0, amount));
  const rupees = Math.floor(safe);
  const paise = Math.round((safe - rupees) * 100);
  const rupeeWords = `${integerToIndianWords(rupees)} Rupee${rupees === 1 ? '' : 's'}`;
  if (paise > 0) {
    return `INR ${rupeeWords} and ${twoDigitsToWords(paise)} Paise Only`;
  }
  return `INR ${rupeeWords} Only`;
}
