const express = require('express');
const crypto = require('crypto');

const app = express();

// Note: Catalyst Authorized Domains handles CORS automatically at the edge.
// Do NOT add manual CORS headers here to avoid duplicate Access-Control-Allow-Origin values.

app.use(express.json({
  limit: '100kb',
  verify: (req, _res, buf) => {
    req.rawBody = buf.toString('utf8');
  }
}));

// Normalize Catalyst /execute prefix if present
app.use((req, res, next) => {
  if (req.url.startsWith('/execute')) {
    req.url = req.url.replace(/^\/execute/, '') || '/';
  }
  next();
});

const CASHFREE_APP_ID = process.env.CASHFREE_APP_ID || process.env.VITE_CASHFREE_APP_ID;
const CASHFREE_SECRET_KEY = process.env.CASHFREE_SECRET_KEY;
const CASHFREE_ENV = process.env.CASHFREE_ENV || process.env.VITE_CASHFREE_ENV || 'sandbox';
const BASE_URL = CASHFREE_ENV === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';

// Authoritative server-side plan catalog (NEVER trust order_amount from client)
const OFFICIAL_PLANS = {
  basic: { id: 'basic', name: 'Basic Monthly', amount: 49, invoiceLimit: 50, months: 1 },
  standard: { id: 'standard', name: 'Standard Quarterly', amount: 129, invoiceLimit: 200, months: 3 },
  premium: { id: 'premium', name: 'Premium Annual', amount: 399, invoiceLimit: 1000, months: 12 },
  addon_50: { id: 'addon_50', name: 'Add-on 50 Invoices', amount: 29, invoiceLimit: 50, months: 0 },
  addon_200: { id: 'addon_200', name: 'Add-on 200 Invoices', amount: 89, invoiceLimit: 200, months: 0 },
  addon_500: { id: 'addon_500', name: 'Add-on 500 Invoices', amount: 199, invoiceLimit: 500, months: 0 }
};

// Create Cashfree Order (Server-authoritative pricing)
app.post('/create-order', async (req, res) => {
  try {
    if (!CASHFREE_APP_ID || !CASHFREE_SECRET_KEY) {
      return res.status(500).json({ error: 'Cashfree credentials are not configured on server' });
    }

    const { plan_id, order_id, customer_details } = req.body;
    const plan = OFFICIAL_PLANS[plan_id];
    if (!plan) {
      return res.status(400).json({ error: 'Invalid or unsupported plan_id' });
    }

    const cleanId = (order_id || `order_sub_${plan.id}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 50);
    const cleanCustomerId = (customer_details?.customer_id || 'cust_guest').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
    const cleanPhone = (customer_details?.customer_phone || '9999999999').replace(/[^0-9]/g, '').slice(-10) || '9999999999';

    // Static, clean return URL per Cashfree API v6 standards.
    const origin = (req.headers.origin && !req.headers.origin.includes('localhost') && !req.headers.origin.includes('127.0.0.1'))
      ? req.headers.origin
      : 'https://invoicein.onslate.in';
    const returnUrl = `${origin.replace(/\/+$/, '')}/?order_id=${encodeURIComponent(cleanId)}`;

    const payload = {
      order_id: cleanId,
      order_amount: plan.amount,
      order_currency: 'INR',
      customer_details: {
        customer_id: cleanCustomerId,
        customer_name: customer_details?.customer_name || 'Valued Customer',
        customer_email: customer_details?.customer_email || 'billing@invoicein.onslate.in',
        customer_phone: cleanPhone
      },
      order_meta: {
        return_url: returnUrl,
        notify_url: `${origin.replace(/\/+$/, '')}/api/cashfree/webhook`
      },
      order_tags: {
        plan_id: plan.id
      },
      order_note: `InvoiceProIn ${plan.name} (${plan.invoiceLimit} invoices)`
    };

    const cfRes = await fetch(`${BASE_URL}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2026-01-01',
        'x-client-id': CASHFREE_APP_ID,
        'x-client-secret': CASHFREE_SECRET_KEY
      },
      body: JSON.stringify(payload)
    });

    const data = await cfRes.json();
    return res.status(cfRes.status).json(data);
  } catch (err) {
    console.error('Error creating Cashfree order:', err);
    return res.status(500).json({ error: err.message || 'Failed to create order' });
  }
});

// Verify Cashfree Order (Returns authoritative status & plan_id)
app.get('/verify-order/:order_id', async (req, res) => {
  try {
    const { order_id } = req.params;
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(order_id)) {
      return res.status(400).json({ error: 'Invalid order_id format' });
    }
    const cfRes = await fetch(`${BASE_URL}/orders/${encodeURIComponent(order_id)}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2026-01-01',
        'x-client-id': CASHFREE_APP_ID,
        'x-client-secret': CASHFREE_SECRET_KEY
      }
    });

    const data = await cfRes.json();
    if (!cfRes.ok) {
      return res.status(cfRes.status).json(data);
    }

    const planId = data.order_tags?.plan_id || null;
    const expectedPlan = planId ? OFFICIAL_PLANS[planId] : null;
    const amountMatches = expectedPlan ? Number(data.order_amount) >= expectedPlan.amount : true;

    return res.status(200).json({
      ...data,
      verified_paid: data.order_status === 'PAID' && amountMatches,
      plan_id: planId
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to verify order' });
  }
});

// Cashfree Webhook Receiver with HMAC-SHA256 verification
app.post('/webhook', (req, res) => {
  try {
    if (!CASHFREE_SECRET_KEY) {
      return res.status(500).json({ error: 'Cashfree webhook secret not configured' });
    }
    const signature = req.headers['x-webhook-signature'];
    const timestamp = req.headers['x-webhook-timestamp'];
    const rawBody = req.rawBody || JSON.stringify(req.body || {});

    if (!signature || !timestamp) {
      return res.status(401).json({ error: 'Missing Cashfree webhook signature headers' });
    }

    const expectedSig = crypto
      .createHmac('sha256', CASHFREE_SECRET_KEY)
      .update(`${timestamp}${rawBody}`)
      .digest('base64');

    const sigBuf = Buffer.from(String(signature), 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return res.status(401).json({ error: 'Invalid Cashfree webhook signature' });
    }

    console.log('[Cashfree Catalyst Webhook Verified]', req.body?.type, req.body?.data?.order?.order_id);
    return res.status(200).json({ status: 'ok' });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Webhook error' });
  }
});

// Root / health check
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'cashfree_api',
    environment: CASHFREE_ENV,
    appIdConfigured: Boolean(CASHFREE_APP_ID)
  });
});

// Export handler supporting both (req, res) and legacy (catalystApp, context, req, res) signatures
module.exports = (param1, param2, param3, param4) => {
  if (param3 && param4 && typeof param3.pipe === 'function') {
    return app(param3, param4);
  }
  return app(param1, param2);
};
