import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractStateCodeFromGstin,
  formatFinancialYearDisplay,
  getIndianFinancialYear,
  isValidGstRate,
  isValidGstin,
  isValidHsnCode,
  isValidPan,
  isValidRule46bNumber,
  normalizeFinancialYearCode,
  resolveIndianState,
} from '../domain/services/IndianGstRegistry.js';
import {
  computeLineGstBreakdown,
  computeSection52Tcs,
  formatInrAmountInWords,
  resolveSupplyTaxContext,
} from '../domain/services/GstCalculator.js';
import { createDocumentTokenService } from '../infrastructure/security/DocumentTokenService.js';

describe('Phase 9 Indian GST Registry & Calculator', () => {
  it('computes Indian Financial Year across Mar 31 / Apr 1 IST boundary', () => {
    assert.equal(getIndianFinancialYear('2026-03-31T12:00:00Z'), '2526');
    assert.equal(getIndianFinancialYear('2026-04-01T00:00:00Z'), '2627');
    assert.equal(getIndianFinancialYear('2026-12-07T14:47:00Z'), '2627');
    assert.equal(formatFinancialYearDisplay('2627'), '2026-27');
    assert.equal(normalizeFinancialYearCode('2026-27'), '2627');
  });

  it('validates GSTIN, PAN, HSN, GST slabs, and Rule 46(b) <=16 char invoice numbers', () => {
    assert.equal(isValidGstin('03AABCU9603R1ZM'), true);
    assert.equal(extractStateCodeFromGstin('03AABCU9603R1ZM'), '03');
    assert.equal(isValidGstin('99AABCU9603R1ZM'), false); // invalid state code 99
    assert.equal(isValidGstin('INVALID'), false);

    assert.equal(isValidPan('AABCU9603R'), true);
    assert.equal(isValidPan('1234567890'), false);

    assert.equal(isValidHsnCode('8518'), true);
    assert.equal(isValidHsnCode('851830'), true);
    assert.equal(isValidHsnCode('85183000'), true);
    assert.equal(isValidHsnCode('85'), false);

    assert.equal(isValidGstRate(18), true);
    assert.equal(isValidGstRate(14), false);

    assert.equal(isValidRule46bNumber('TI/2627/000001'), true);
    assert.equal(isValidRule46bNumber('TI_2627_000001'), false);
    assert.equal(isValidRule46bNumber('TI/2026-27/0000001'), false); // 18 chars > 16
  });

  it('resolves intra-state CGST+SGST, inter-state IGST, and UTGST accurately', () => {
    const intra = resolveSupplyTaxContext({
      sellerStateCode: '03',
      placeOfSupplyState: 'Punjab',
      sellerRegistrationType: 'regular',
    });
    assert.equal(intra.isInterState, false);
    assert.equal(intra.isUtgst, false);

    const inter = resolveSupplyTaxContext({
      sellerStateCode: '03',
      placeOfSupplyState: 'Delhi',
      sellerRegistrationType: 'regular',
    });
    assert.equal(inter.isInterState, true);

    const ut = resolveSupplyTaxContext({
      sellerStateCode: '04',
      placeOfSupplyState: 'Chandigarh',
      sellerRegistrationType: 'regular',
    });
    assert.equal(ut.isInterState, false);
    assert.equal(ut.isUtgst, true);
    assert.equal(resolveIndianState('New Delhi')?.code, '07');
  });

  it('maintains exact paise invariant on tax-inclusive and tax-exclusive GST breakdown', () => {
    const inclusive = computeLineGstBreakdown({
      netLineAmount: 1180,
      gstRate: 18,
      isTaxInclusive: true,
      taxCategory: 'taxable',
      sellerRegistrationType: 'regular',
      isInterState: false,
    });
    assert.equal(inclusive.taxableAmount, 1000);
    assert.equal(inclusive.cgstAmount, 90);
    assert.equal(inclusive.sgstAmount, 90);
    assert.equal(inclusive.igstAmount, 0);
    assert.equal(inclusive.lineTotal, 1180);

    // Odd paise split must sum exactly to netLineAmount
    const oddPaise = computeLineGstBreakdown({
      netLineAmount: 499,
      gstRate: 5,
      isTaxInclusive: true,
      taxCategory: 'taxable',
      sellerRegistrationType: 'regular',
      isInterState: false,
    });
    assert.equal(
      Math.round((oddPaise.taxableAmount + oddPaise.cgstAmount + oddPaise.sgstAmount) * 100) / 100,
      499,
    );

    // Composition seller charges zero GST
    const comp = computeLineGstBreakdown({
      netLineAmount: 500,
      gstRate: 18,
      isTaxInclusive: true,
      taxCategory: 'taxable',
      sellerRegistrationType: 'composition',
      isInterState: false,
    });
    assert.equal(comp.totalTaxAmount, 0);
    assert.equal(comp.taxableAmount, 500);
  });

  it('computes 0.5% Section 52 TCS and INR amount in words', () => {
    const tcs = computeSection52Tcs({
      taxableValue: 2000,
      isInterState: false,
      isSellerRegularGst: true,
    });
    assert.ok(tcs);
    assert.equal(tcs!.tcsTotal, 10);
    assert.equal(tcs!.tcsCgst, 5);
    assert.equal(tcs!.tcsSgst, 5);

    assert.equal(formatInrAmountInWords(1250.5), 'INR One Thousand Two Hundred Fifty Rupees and Fifty Paise Only');
  });

  it('creates and verifies HMAC-SHA256 document download tokens and rejects tampering', () => {
    const svc = createDocumentTokenService({ secret: 'super_secret_test_key_123456' });
    const token = svc.createDownloadToken({
      documentId: 'doc-1',
      recipientUserId: 'user-1',
      ttlHours: 24,
    });
    const decoded = svc.verifyDownloadToken(token);
    assert.equal(decoded.documentId, 'doc-1');
    assert.equal(decoded.recipientUserId, 'user-1');

    assert.throws(() => svc.verifyDownloadToken(`${token}tampered`));
  });
});
