/**
 * Transactional Email Client for InvoiceProIn
 * Dispatches templated emails via Catalyst Production backend → Resend REST API.
 * Never holds API keys in the browser.
 */

const DEFAULT_FUNCTION_URL =
  import.meta.env.VITE_CASHFREE_FUNCTION_URL ||
  'https://invoicepro-60091577554.catalystserverless.in/server/cashfree_api';

const getSendEmailUrl = () => {
  const base = DEFAULT_FUNCTION_URL.replace(/\/$/, '');
  return `${base}/send-email`;
};

async function postEmail(
  type: 'welcome' | 'payment_receipt' | 'invoice_share',
  to: string,
  data: Record<string, unknown>
): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  if (!to || !to.includes('@')) {
    return { ok: false, error: 'Missing recipient email address' };
  }
  try {
    const res = await fetch(getSendEmailUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, to: to.trim(), data }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    return { ok: Boolean(json.ok), skipped: Boolean(json.skipped), error: json.error };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while sending email' };
  }
}

export const sendWelcomeEmail = (params: { to: string; userName?: string }) =>
  postEmail('welcome', params.to, { userName: params.userName });

export const sendPaymentReceiptEmail = (params: {
  to: string;
  customerName?: string;
  planName: string;
  amount: number;
  orderId: string;
  invoiceLimit: number;
  validUntil?: string;
}) => postEmail('payment_receipt', params.to, params);

export const sendInvoiceEmail = (params: {
  to: string;
  clientName: string;
  companyName: string;
  companyEmail?: string;
  documentTitle: string;
  invoiceNumber: string;
  issueDate?: string;
  dueDate?: string;
  grandTotal: number;
  balanceDue: number;
  upiId?: string;
}) => postEmail('invoice_share', params.to, params);
