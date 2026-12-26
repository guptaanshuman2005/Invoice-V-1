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
const RESEND_API_KEY = process.env.RESEND_API_KEY;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const escapeHtml = (val) =>
  String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

async function sendViaResend({ from, to, replyTo, subject, html }) {
  if (!RESEND_API_KEY) {
    return { ok: false, skipped: true, reason: 'RESEND_API_KEY not configured' };
  }
  const payload = { from, to: [to], subject, html };
  if (replyTo && EMAIL_RE.test(replyTo)) {
    payload.reply_to = replyTo;
  }
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${RESEND_API_KEY}`
    },
    body: JSON.stringify(payload)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    return { ok: false, status: resp.status, error: data.message || data.name || 'Resend API error' };
  }
  return { ok: true, id: data.id };
}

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

// Transactional Email Endpoint (Resend REST API — strict allowlisted templates only)
app.post('/send-email', async (req, res) => {
  try {
    const { type, to, data = {} } = req.body || {};
    if (!to || !EMAIL_RE.test(String(to).trim())) {
      return res.status(400).json({ error: 'Valid recipient email address is required' });
    }
    const recipient = String(to).trim();

    let from = 'InvoiceProIn <support@invoiceproin.com>';
    let replyTo = 'support@invoiceproin.com';
    let subject = '';
    let html = '';

    if (type === 'welcome') {
      const name = escapeHtml(data.userName || 'there');
      subject = 'Welcome to InvoiceProIn — GST Billing Made Simple';
      html = `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
          <h2 style="margin:0 0 12px;color:#4f46e5;">Welcome to InvoiceProIn!</h2>
          <p style="font-size:14px;line-height:1.6;">Hi ${name},</p>
          <p style="font-size:14px;line-height:1.6;">Your InvoiceProIn workspace is ready. You can now create GST-compliant Tax Invoices, Delivery Challans, Proforma Invoices, and Party Khata statements in seconds.</p>
          <div style="margin:24px 0;">
            <a href="https://www.invoiceproin.com" style="display:inline-block;padding:12px 22px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Open InvoiceProIn →</a>
          </div>
          <p style="font-size:12px;color:#64748b;margin-top:24px;">Need help? Simply reply to this email or write to support@invoiceproin.com.</p>
        </div>`;
    } else if (type === 'payment_receipt') {
      from = 'InvoiceProIn Billing <billing@invoiceproin.com>';
      replyTo = 'billing@invoiceproin.com';
      const name = escapeHtml(data.customerName || 'Valued Customer');
      const planName = escapeHtml(data.planName || 'Subscription Plan');
      const amount = Number(data.amount || 0).toFixed(2);
      const orderId = escapeHtml(data.orderId || 'N/A');
      const limit = Number(data.invoiceLimit || 0);
      const validUntil = data.validUntil ? escapeHtml(new Date(data.validUntil).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })) : 'Active';
      subject = `Payment Receipt — ₹${amount} (${planName}) | InvoiceProIn`;
      html = `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
          <div style="display:inline-block;padding:4px 10px;background:#dcfce7;color:#166534;border-radius:999px;font-size:12px;font-weight:600;margin-bottom:12px;">PAYMENT CONFIRMED</div>
          <h2 style="margin:0 0 8px;color:#0f172a;">Thank you for upgrading, ${name}!</h2>
          <p style="font-size:14px;color:#475569;margin:0 0 20px;">Here is your official payment receipt for InvoiceProIn.</p>
          <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
            <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Order ID</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${orderId}</td></tr>
            <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Plan</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${planName}</td></tr>
            <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Invoice Credits</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${limit} invoices</td></tr>
            <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Valid Until</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${validUntil}</td></tr>
            <tr><td style="padding:10px 0;color:#0f172a;font-weight:700;">Amount Paid</td><td style="padding:10px 0;text-align:right;color:#4f46e5;font-weight:700;font-size:16px;">₹${amount}</td></tr>
          </table>
          <a href="https://www.invoiceproin.com" style="display:inline-block;padding:10px 18px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Go to Dashboard →</a>
          <p style="font-size:12px;color:#64748b;margin-top:24px;">Questions about your invoice? Reply to billing@invoiceproin.com or contact support@invoiceproin.com.</p>
        </div>`;
    } else if (type === 'invoice_share') {
      from = 'InvoiceProIn <billing@invoiceproin.com>';
      const companyName = escapeHtml(data.companyName || 'Business');
      const clientName = escapeHtml(data.clientName || 'Valued Client');
      const docTitle = escapeHtml(data.documentTitle || 'Tax Invoice');
      const invNum = escapeHtml(data.invoiceNumber || '');
      const issueDate = escapeHtml(data.issueDate || '');
      const dueDate = escapeHtml(data.dueDate || '');
      const grandTotal = Number(data.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const balanceDue = Number(data.balanceDue ?? data.grandTotal ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const upiId = data.upiId ? escapeHtml(data.upiId) : '';
      if (data.companyEmail && EMAIL_RE.test(String(data.companyEmail))) {
        replyTo = String(data.companyEmail).trim();
      }
      subject = `${docTitle} ${invNum} from ${companyName} — ₹${grandTotal}`;
      html = `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
          <h2 style="margin:0 0 6px;color:#0f172a;">${docTitle} ${invNum}</h2>
          <p style="font-size:13px;color:#64748b;margin:0 0 20px;">Sent by <strong>${companyName}</strong> via InvoiceProIn</p>
          <p style="font-size:14px;line-height:1.6;">Hello ${clientName},</p>
          <p style="font-size:14px;line-height:1.6;">Please find the summary of your ${docTitle.toLowerCase()} below:</p>
          <table style="width:100%;border-collapse:collapse;font-size:14px;margin:16px 0 20px;">
            <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Document #</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${invNum}</td></tr>
            ${issueDate ? `<tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Issue Date</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;">${issueDate}</td></tr>` : ''}
            ${dueDate ? `<tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Due Date</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;">${dueDate}</td></tr>` : ''}
            <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Total Amount</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">₹${grandTotal}</td></tr>
            <tr><td style="padding:10px 0;color:#0f172a;font-weight:700;">Balance Due</td><td style="padding:10px 0;text-align:right;color:#4f46e5;font-weight:700;font-size:16px;">₹${balanceDue}</td></tr>
          </table>
          ${upiId ? `<div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;margin-bottom:16px;"><strong>Pay via UPI:</strong> ${upiId}</div>` : ''}
          <p style="font-size:12px;color:#64748b;margin-top:20px;">Reply directly to this email to contact ${companyName}. Powered by <a href="https://www.invoiceproin.com" style="color:#4f46e5;text-decoration:none;">InvoiceProIn</a>.</p>
        </div>`;
    } else {
      return res.status(400).json({ error: 'Unsupported email template type' });
    }

    const result = await sendViaResend({ from, to: recipient, replyTo, subject, html });
    if (!result.ok && !result.skipped) {
      return res.status(result.status || 502).json({ error: result.error || 'Failed to send email' });
    }
    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Email dispatch error' });
  }
});

// Root / health check
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'cashfree_api',
    environment: CASHFREE_ENV,
    appIdConfigured: Boolean(CASHFREE_APP_ID),
    emailConfigured: Boolean(RESEND_API_KEY)
  });
});

// Export handler supporting both (req, res) and legacy (catalystApp, context, req, res) signatures
module.exports = (param1, param2, param3, param4) => {
  if (param3 && param4 && typeof param3.pipe === 'function') {
    return app(param3, param4);
  }
  return app(param1, param2);
};
