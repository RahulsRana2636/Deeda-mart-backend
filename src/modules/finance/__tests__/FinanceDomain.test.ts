import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNetPlatformEarnings,
  maskAccountNumber,
  roundCurrency,
  validateCommissionRateBps,
  validateIfscCode,
  validatePayoutAccountInput,
  validateUpiId,
} from '../domain/entities/FinanceEntities.js';
import { ValidationError } from '../../../shared/errors/DomainErrors.js';

describe('Finance Domain Entities & Validators', () => {
  it('computes net platform earnings net of reversed commissions and platform subsidies', () => {
    const net = computeNetPlatformEarnings({
      grossCommission: 1250.5,
      commissionReversed: 150.25,
      subsidiesBorne: 300.0,
      adjustments: 25.0,
    });
    assert.equal(net, 825.25);
  });

  it('validates commission rate bps bounds (0 to 10000)', () => {
    assert.equal(validateCommissionRateBps(0), 0);
    assert.equal(validateCommissionRateBps(1000), 1000);
    assert.equal(validateCommissionRateBps(10000), 10000);
    assert.throws(() => validateCommissionRateBps(-1), ValidationError);
    assert.throws(() => validateCommissionRateBps(10001), ValidationError);
    assert.throws(() => validateCommissionRateBps(12.5), ValidationError);
  });

  it('validates IFSC and UPI formats and masks account numbers', () => {
    assert.equal(validateIfscCode('hdfc0001234'), 'HDFC0001234');
    assert.throws(() => validateIfscCode('INVALID'), ValidationError);

    assert.equal(validateUpiId('Merchant.Pay@OKAxis'), 'merchant.pay@okaxis');
    assert.throws(() => validateUpiId('not-a-upi'), ValidationError);

    assert.equal(maskAccountNumber('123456789012'), '********9012');
    assert.equal(maskAccountNumber('1234'), '1234');
    assert.equal(maskAccountNumber(null), null);
  });

  it('validates bank_account and upi payout account inputs', () => {
    const bank = validatePayoutAccountInput({
      shopId: 'shop-1',
      accountType: 'bank_account',
      accountHolderName: 'Aarav Traders',
      bankName: 'HDFC Bank',
      accountNumber: '1234 5678 9012',
      ifscCode: 'hdfc0001234',
    });
    assert.equal(bank.accountNumber, '123456789012');
    assert.equal(bank.ifscCode, 'HDFC0001234');

    const upi = validatePayoutAccountInput({
      shopId: 'shop-1',
      accountType: 'upi',
      accountHolderName: 'Aarav Traders',
      upiId: 'aarav@okhdfcbank',
    });
    assert.equal(upi.upiId, 'aarav@okhdfcbank');

    assert.throws(
      () =>
        validatePayoutAccountInput({
          shopId: 'shop-1',
          accountType: 'bank_account',
          accountHolderName: 'Aarav',
          bankName: 'HDFC',
          accountNumber: '123',
          ifscCode: 'HDFC0001234',
        }),
      ValidationError,
    );
  });

  it('rounds currency safely to 2 decimals', () => {
    assert.equal(roundCurrency(10.005), 10.01);
    assert.equal(roundCurrency(99.994), 99.99);
  });
});
