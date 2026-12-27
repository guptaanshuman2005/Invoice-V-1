import type { BankAccount } from '../types';

const SAFE_ACCOUNT_RE = /^[A-Za-z0-9]{6,22}$/;
const SAFE_IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/**
 * Safely constructs a standard UPI payment URI using validated account/IFSC
 * and URI-encoded query parameters to prevent parameter injection.
 */
export function buildSafeUpiUrl(
  bank: Pick<BankAccount, 'accountNumber' | 'ifsc'> | undefined | null,
  companyName: string | undefined,
  amount: number
): string {
  if (!bank) return '';
  const account = String(bank.accountNumber || '').trim();
  const ifsc = String(bank.ifsc || '').trim().toUpperCase();
  if (!SAFE_ACCOUNT_RE.test(account) || !SAFE_IFSC_RE.test(ifsc)) return '';
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount.toFixed(2) : '0.00';
  const pa = encodeURIComponent(`${account}@${ifsc}.ifsc.npci`);
  const pn = encodeURIComponent((companyName || 'InvoicePay').trim().slice(0, 80));
  return `upi://pay?pa=${pa}&pn=${pn}&am=${encodeURIComponent(safeAmount)}&cu=INR`;
}
