import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeGstinChecksum,
  validateGstin,
  validatePan,
  validateIfsc,
  validateNonNegative,
} from '../utils/validation';
import { checkInvoiceQuota, getSubscriptionDisplay, getFinancialYear } from '../utils/subscriptionUtils';
import { escapeHtml, getInvoicePaymentSummary } from '../utils/invoiceUtils';
import { sanitizeCsvCell } from '../utils/csvExport';
import { buildSafeUpiUrl } from '../utils/upi';
import type { Company, Invoice } from '../types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_test',
    ownerId: 'user_test',
    details: {
      name: 'Acme Traders',
      address: '1 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      zip: '560001',
      phone: '9876543210',
      email: 'billing@acme.test',
      gstin: '',
      pan: '',
      logo: null,
      invoicePrefix: 'INV-',
      nextInvoiceNumber: 1,
    },
    bankAccounts: [],
    clients: [],
    items: [],
    transporters: [],
    invoices: [],
    quotations: [],
    recurringInvoices: [],
    stockHistory: [],
    expenses: [],
    ...overrides,
  };
}

function makeInvoices(count: number): Invoice[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `inv_${i + 1}`,
    invoiceNumber: `INV-${i + 1}`,
    client: {
      id: 'cli_1',
      name: 'Client A',
      address: '',
      city: '',
      state: 'Karnataka',
      zip: '',
      phone: '',
      email: '',
    },
    items: [],
    issueDate: '2026-12-01',
    dueDate: '2026-12-31',
    status: 'Unpaid',
    subtotal: 1000,
    totalGst: 180,
    cgst: 90,
    sgst: 90,
    igst: 0,
    grandTotal: 1180,
    amountInWords: '',
    notes: '',
  }));
}

describe('GSTIN / PAN / IFSC / Numeric Validation', () => {
  it('validates a genuine Mod-36 GSTIN checksum and rejects tampered check digits', () => {
    const base14 = '29AABCU9603R1Z';
    const check = computeGstinChecksum(base14);
    const valid = `${base14}${check}`;
    assert.equal(validateGstin(valid, { expectedState: 'Karnataka', expectedPan: 'AABCU9603R' }), null);

    const wrongCheck = check === 'A' ? 'B' : 'A';
    assert.match(validateGstin(`${base14}${wrongCheck}`) || '', /checksum/i);
    assert.match(validateGstin(valid, { expectedState: 'Maharashtra' }) || '', /state code/i);
    assert.match(validateGstin(valid, { expectedPan: 'ZZZZZ9999Z' }) || '', /PAN/i);
  });

  it('rejects negative item quantities/prices and invalid PAN/IFSC', () => {
    assert.equal(validateNonNegative(-1), 'Value cannot be negative.');
    assert.equal(validateNonNegative('-5'), 'Value cannot be negative.');
    assert.equal(validateNonNegative(0), null);
    assert.equal(validateNonNegative(100), null);
    assert.equal(validatePan('AABCU9603R'), null);
    assert.notEqual(validatePan('INVALID'), null);
    assert.equal(validateIfsc('HDFC0001234'), null);
    assert.notEqual(validateIfsc('HDFC1001234'), null);
  });
});

describe('Subscription Quota & Add-On Pause Logic (Option A)', () => {
  it('allows up to 5 invoices on Free tier and blocks the 6th', () => {
    assert.equal(checkInvoiceQuota(makeCompany({ invoices: makeInvoices(4) })).allowed, true);
    const blocked = checkInvoiceQuota(makeCompany({ invoices: makeInvoices(5) }));
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.reason, 'free_limit_reached');
    assert.equal(blocked.limit, 5);
  });

  it('pauses add-on credits after prepaid expiry and unlocks them upon renewal', () => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const expiredCompany = makeCompany({
      invoices: makeInvoices(5),
      subscription: {
        plan: 'basic',
        status: 'active',
        invoiceCount: 5,
        invoiceLimit: 50,
        addonInvoices: 500,
        currentPeriodEnd: past,
      },
    });
    const expiredQuota = checkInvoiceQuota(expiredCompany);
    assert.equal(expiredQuota.plan, 'free');
    assert.equal(expiredQuota.status, 'expired');
    assert.equal(expiredQuota.allowed, false);
    assert.equal(expiredQuota.pausedAddonInvoices, 500);
    assert.equal(getSubscriptionDisplay(expiredCompany.subscription).isExpired, true);

    const future = new Date(Date.now() + 86_400_000 * 30).toISOString();
    const renewedCompany = makeCompany({
      invoices: makeInvoices(5),
      subscription: {
        plan: 'basic',
        status: 'active',
        invoiceCount: 5,
        invoiceLimit: 50,
        addonInvoices: 500,
        currentPeriodEnd: future,
      },
    });
    const renewedQuota = checkInvoiceQuota(renewedCompany);
    assert.equal(renewedQuota.plan, 'basic');
    assert.equal(renewedQuota.allowed, true);
    assert.equal(renewedQuota.limit, 550);
    assert.equal(renewedQuota.pausedAddonInvoices, 0);
  });

  it('keeps cancelled plan active through current period end', () => {
    const future = new Date(Date.now() + 86_400_000 * 10).toISOString();
    const company = makeCompany({
      invoices: makeInvoices(12),
      subscription: {
        plan: 'standard',
        status: 'cancelled',
        invoiceCount: 12,
        invoiceLimit: 200,
        addonInvoices: 0,
        currentPeriodEnd: future,
      },
    });
    const quota = checkInvoiceQuota(company);
    assert.equal(quota.allowed, true);
    assert.equal(quota.status, 'cancelled');
    assert.equal(quota.remainingInvoices, 188);
  });

  it('computes Indian Financial Year correctly', () => {
    assert.equal(getFinancialYear('2026-04-01'), 'FY 2026-27');
    assert.equal(getFinancialYear('2026-03-31'), 'FY 2025-26');
  });
});

describe('HTML Escaping & Partial Payment Summary', () => {
  it('escapes XSS characters cleanly', () => {
    assert.equal(
      escapeHtml('<script>alert("xss")</script>'),
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'
    );
  });

  it('calculates partial payment balance and status accurately', () => {
    const inv = makeInvoices(1)[0];
    inv.grandTotal = 1000;
    inv.payments = [
      { id: 'p1', date: '2026-12-02', amount: 300.25, mode: 'UPI' },
      { id: 'p2', date: '2026-12-03', amount: 199.75, mode: 'Cash' },
    ];
    const partial = getInvoicePaymentSummary(inv);
    assert.equal(partial.totalPaid, 500);
    assert.equal(partial.balanceDue, 500);
    assert.equal(partial.status, 'Partially Paid');
    assert.equal(partial.progressPercentage, 50);

    inv.payments.push({ id: 'p3', date: '2026-12-04', amount: 500, mode: 'Bank Transfer' });
    const paid = getInvoicePaymentSummary(inv);
    assert.equal(paid.balanceDue, 0);
    assert.equal(paid.status, 'Paid');
    assert.equal(paid.progressPercentage, 100);
  });

  it('neutralizes CSV formula injection while preserving negative numbers', () => {
    assert.equal(sanitizeCsvCell('=cmd|"/C calc"!A0'), "'=cmd|\"\"/C calc\"\"!A0");
    assert.equal(sanitizeCsvCell('  +SUM(A1:A2)'), "'  +SUM(A1:A2)");
    assert.equal(sanitizeCsvCell('\n@HYPERLINK("http://x")'), "'\n@HYPERLINK(\"\"http://x\"\")");
    assert.equal(sanitizeCsvCell('-42.50'), '-42.50');
  });

  it('validates and URI-encodes UPI payment links without leaking invalid input', () => {
    const valid = buildSafeUpiUrl({ accountNumber: '502000123456', ifsc: 'HDFC0001234' }, 'Acme & Co', 1180);
    assert.ok(valid.startsWith('upi://pay?pa=502000123456%40HDFC0001234.ifsc.npci'));
    assert.ok(valid.includes('pn=Acme%20%26%20Co'));
    assert.ok(valid.includes('am=1180.00'));
    assert.equal(buildSafeUpiUrl({ accountNumber: '123&am=1', ifsc: 'HDFC0001234' }, 'Acme', 1180), '');
    assert.equal(buildSafeUpiUrl({ accountNumber: '502000123456', ifsc: 'INVALID' }, 'Acme', 1180), '');
  });
});
