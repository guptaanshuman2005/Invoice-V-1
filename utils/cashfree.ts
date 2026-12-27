/**
 * Cashfree Payments Integration for InvoicePro
 * Supports Cashfree JS SDK v3 with Sandbox & Production modes
 */
import { getFirebaseIdToken } from './firebaseAuth';

export type SubscriptionPlanId = 'basic' | 'standard' | 'premium';
export type AddonPackId = 'addon_50' | 'addon_200' | 'addon_500';
export type CashfreePlanId = SubscriptionPlanId | AddonPackId;

export interface SubscriptionPlan {
  id: CashfreePlanId;
  name: string;
  amount: number; // in INR
  billingPeriod: 'monthly' | 'quarterly' | 'yearly' | 'one-time';
  invoiceLimit: number;
  isAddon?: boolean;
}

export const SUBSCRIPTION_PLANS: Record<SubscriptionPlanId, SubscriptionPlan> = {
  basic: {
    id: 'basic',
    name: 'Basic',
    amount: 49,
    billingPeriod: 'monthly',
    invoiceLimit: 50,
  },
  standard: {
    id: 'standard',
    name: 'Standard',
    amount: 129,
    billingPeriod: 'quarterly',
    invoiceLimit: 200,
  },
  premium: {
    id: 'premium',
    name: 'Premium',
    amount: 399,
    billingPeriod: 'yearly',
    invoiceLimit: 1000,
  },
};

export const ADDON_PACKS: Record<AddonPackId, SubscriptionPlan> = {
  addon_50: {
    id: 'addon_50',
    name: '+50 Invoices Pack',
    amount: 29,
    billingPeriod: 'one-time',
    invoiceLimit: 50,
    isAddon: true,
  },
  addon_200: {
    id: 'addon_200',
    name: '+200 Invoices Pack',
    amount: 89,
    billingPeriod: 'one-time',
    invoiceLimit: 200,
    isAddon: true,
  },
  addon_500: {
    id: 'addon_500',
    name: '+500 Invoices Pack',
    amount: 199,
    billingPeriod: 'one-time',
    invoiceLimit: 500,
    isAddon: true,
  },
};

export const ALL_PLANS: Record<CashfreePlanId, SubscriptionPlan> = {
  ...SUBSCRIPTION_PLANS,
  ...ADDON_PACKS,
};

declare global {
  interface Window {
    Cashfree?: (config: { mode: 'sandbox' | 'production' }) => any;
  }
}

export const isCashfreeConfigured = true;

export const getCashfreeMode = (): 'sandbox' | 'production' => {
  return (import.meta.env.VITE_CASHFREE_ENV === 'production') ? 'production' : 'sandbox';
};

// Cached singleton instance to adhere to Cashfree SDK v3 initialization rules
let cachedCashfreeInstance: any = null;

export async function getCashfreeInstance(): Promise<any> {
  if (cachedCashfreeInstance) return cachedCashfreeInstance;
  if (typeof window === 'undefined') return null;

  if (typeof window.Cashfree === 'function') {
    const mode = getCashfreeMode();
    cachedCashfreeInstance = window.Cashfree({ mode });
    return cachedCashfreeInstance;
  }

  // Poll briefly in case the script tag in index.html is still initializing
  return new Promise((resolve) => {
    let retries = 0;
    const interval = setInterval(() => {
      retries++;
      if (typeof window.Cashfree === 'function') {
        clearInterval(interval);
        const mode = getCashfreeMode();
        cachedCashfreeInstance = window.Cashfree({ mode });
        resolve(cachedCashfreeInstance);
      } else if (retries >= 30) {
        clearInterval(interval);
        resolve(null);
      }
    }, 100);
  });
}

const DEFAULT_CATALYST_FUNCTION_URL = (
  import.meta.env.VITE_CASHFREE_FUNCTION_URL ||
  'https://invoicepro-60091577554.catalystserverless.in/server/cashfree_api'
).replace(/\/$/, '');

const getCashfreeApiUrls = () => {
  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  return {
    isLocal,
    createOrderUrl: isLocal ? '/api/cashfree/create-order' : `${DEFAULT_CATALYST_FUNCTION_URL}/create-order`,
    verifyOrderBaseUrl: isLocal ? '/api/cashfree/verify-order' : `${DEFAULT_CATALYST_FUNCTION_URL}/verify-order`,
    activateSubscriptionUrl: `${DEFAULT_CATALYST_FUNCTION_URL}/workspace/activate-subscription`,
    subscriptionStatusUrl: `${DEFAULT_CATALYST_FUNCTION_URL}/workspace/subscription-status`,
  };
};

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await getFirebaseIdToken();
  if (token) headers['X-Firebase-Token'] = token;
  return headers;
}

export interface ServerActivationResult {
  ok: boolean;
  code?: string;
  error?: string;
  subscription?: any;
  displayPlanName?: string;
  amount?: number;
  invoiceLimit?: number;
  validUntil?: string;
  orderId?: string;
}

/**
 * Server-authoritative subscription & add-on activation.
 * Verifies the Cashfree PAID order server-side, locks replay IDs, persists to Catalyst DB,
 * and dispatches the official payment receipt email from the backend.
 */
export async function activateServerSubscription(
  companyId: string,
  orderId: string
): Promise<ServerActivationResult> {
  try {
    const token = await getFirebaseIdToken();
    if (!token) {
      return { ok: false, error: 'Please sign in again to activate your subscription.' };
    }
    const { activateSubscriptionUrl } = getCashfreeApiUrls();
    const res = await fetch(activateSubscriptionUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Token': token,
      },
      body: JSON.stringify({ companyId, orderId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, code: data?.code, error: data?.error || `HTTP ${res.status}` };
    }
    return data as ServerActivationResult;
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while activating subscription.' };
  }
}

/**
 * Toggles cancel/reactivate status on an existing paid plan via the backend.
 */
export async function updateServerSubscriptionStatus(
  companyId: string,
  status: 'active' | 'cancelled'
): Promise<{ ok: boolean; subscription?: any; error?: string }> {
  try {
    const token = await getFirebaseIdToken();
    if (!token) {
      return { ok: false, error: 'Please sign in again to update your subscription.' };
    }
    const { subscriptionStatusUrl } = getCashfreeApiUrls();
    const res = await fetch(subscriptionStatusUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Token': token,
      },
      body: JSON.stringify({ companyId, status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.error || `HTTP ${res.status}` };
    }
    return data;
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while updating subscription.' };
  }
}

export interface VerifiedOrderResult {
  paid: boolean;
  orderId: string;
  orderStatus: string;
  orderAmount: number;
  planId: CashfreePlanId | null;
}

/**
 * Verifies a Cashfree order server-side and validates status + minimum amount.
 */
export async function verifyCashfreeOrder(
  orderId: string,
  expectedPlanId?: CashfreePlanId
): Promise<VerifiedOrderResult | null> {
  if (!/^[a-zA-Z0-9_-]{1,50}$/.test(orderId)) return null;
  const { verifyOrderBaseUrl } = getCashfreeApiUrls();

  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`${verifyOrderBaseUrl}/${encodeURIComponent(orderId)}`, { headers });
    if (!res.ok) return null;
    const data = await res.json();

    const rawPlanId = (data.plan_id || expectedPlanId || null) as CashfreePlanId | null;
    const plan = rawPlanId && Object.prototype.hasOwnProperty.call(ALL_PLANS, rawPlanId)
      ? ALL_PLANS[rawPlanId]
      : null;
    const amount = Number(data.order_amount) || 0;
    const amountValid = Boolean(plan && data.order_currency === 'INR' && amount >= plan.amount);
    const paid = data.order_status === 'PAID' && amountValid;

    return {
      paid,
      orderId,
      orderStatus: String(data.order_status || 'UNKNOWN'),
      orderAmount: amount,
      planId: plan ? plan.id : null,
    };
  } catch (err) {
    console.error('[Cashfree] Server verification error:', err);
    return null;
  }
}

/**
 * Initiates checkout via Cashfree JS SDK v3 with server-authoritative pricing & strict verification.
 */
export async function initiateCashfreePayment({
  planId,
  companyId,
  customerName,
  customerEmail,
  customerPhone = '9999999999',
  onSuccess,
  onFailure,
}: {
  planId: CashfreePlanId;
  companyId?: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  onSuccess: (orderId: string, plan: SubscriptionPlan) => void;
  onFailure: (err: any) => void;
}): Promise<void> {
  const plan = Object.prototype.hasOwnProperty.call(ALL_PLANS, planId) ? ALL_PLANS[planId] : null;
  if (!plan) {
    onFailure(new Error(`Invalid subscription plan: ${planId}`));
    return;
  }

  const cleanPhone = customerPhone.replace(/[^0-9]/g, '').slice(-10) || '9999999999';
  const cleanCustomerId = (customerEmail ? customerEmail.replace(/[^a-zA-Z0-9_-]/g, '_') : 'guest_cust').slice(0, 50);

  // Send plan_id & companyId — server generates CSPRNG order_id and computes authoritative INR price
  const orderPayload = {
    plan_id: plan.id,
    ...(companyId ? { companyId } : {}),
    customer_details: {
      customer_id: cleanCustomerId,
      customer_name: customerName || 'Valued Customer',
      customer_email: customerEmail || 'billing@invoiceproin.com',
      customer_phone: cleanPhone,
    },
  };

  const { isLocal, createOrderUrl } = getCashfreeApiUrls();
  const mode = getCashfreeMode();

  // Attempt backend S2S order creation
  try {
    const headers = await getAuthHeaders();
    const response = await fetch(createOrderUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(orderPayload),
    });

    if (response.ok) {
      const orderData = await response.json();
      const paymentSessionId = orderData.payment_session_id;
      const serverOrderId = String(orderData.order_id || '');

      if (paymentSessionId && serverOrderId) {
        const cashfreeInstance = await getCashfreeInstance();
        if (cashfreeInstance) {
          const result = await cashfreeInstance.checkout({
            paymentSessionId,
            redirectTarget: '_modal',
          });

          // Handle the 3 terminal states of cashfree.checkout
          if (result.error) {
            onFailure(new Error(result.error.message || 'Payment was not completed.'));
            return;
          }

          if (result.redirect) {
            // Redirect checkout active - page will reload via return_url with ?order_id=...
            return;
          }

          if (result.paymentDetails) {
            // Strictly verify server-side for PAID status & exact amount before upgrading
            const verified = await verifyCashfreeOrder(serverOrderId, plan.id);
            if (verified?.paid) {
              onSuccess(serverOrderId, plan);
            } else {
              onFailure(
                new Error(
                  `Payment could not be verified yet (status: ${verified?.orderStatus || 'PENDING'}). If money was debited, it will reflect shortly.`
                )
              );
            }
            return;
          }
        }
      }
    } else {
      const errData = await response.json().catch(() => ({}));
      if (mode === 'production') {
        onFailure(new Error(errData?.message || errData?.error || 'Could not initiate payment. Please try again.'));
        return;
      }
    }
  } catch (backendErr) {
    console.warn('[Cashfree] Backend S2S creation unavailable:', backendErr);
    if (mode === 'production') {
      onFailure(new Error('Payment server is temporarily unreachable. Please try again in a moment.'));
      return;
    }
  }

  // Local-only Sandbox Simulator Fallback (NEVER allowed in production mode)
  if (!isLocal || mode === 'production') {
    onFailure(new Error('Payment gateway could not be initialized. Please try again later.'));
    return;
  }

  const localOrderId = `${plan.isAddon ? 'order_addon_' : 'order_sub_'}${plan.id}_${Date.now()}`;
  const isConfirmed = window.confirm(
    `[Local Sandbox Simulator]\n\n` +
    `Plan: ${plan.name} (₹${plan.amount} / ${plan.billingPeriod})\n` +
    `Limit: ${plan.invoiceLimit} Invoices Included\n` +
    `Customer: ${customerName || customerEmail}\n` +
    `Order ID: ${localOrderId}\n\n` +
    `Simulate a successful Cashfree payment now?`
  );

  if (isConfirmed) {
    onSuccess(localOrderId, plan);
  } else {
    onFailure(new Error('Payment was canceled by user.'));
  }
}
