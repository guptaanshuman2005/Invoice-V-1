const express = require('express');
const crypto = require('crypto');
let catalystSdk = null;
try {
  catalystSdk = require('zcatalyst-sdk-node');
} catch (err) {
  console.warn('[cashfree_api] zcatalyst-sdk-node unavailable:', err.message);
}

const app = express();

// Note: Catalyst Authorized Domains handles CORS automatically at the edge.
// Do NOT add manual CORS headers here to avoid duplicate Access-Control-Allow-Origin values.

app.use(express.json({
  limit: '5mb',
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
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'invoicein-c8046';
const STRATUS_BUCKET = process.env.CATALYST_STRATUS_BUCKET || 'invoicepro-assets-76189';
const STRATUS_BUCKET_URL = (process.env.CATALYST_STRATUS_BUCKET_URL || 'https://invoicepro-assets-76189.zohostratus.in').replace(/\/$/, '');
const WORKSPACE_CHUNK_SIZE = 8500;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;
const SAFE_UID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const GSTIN_RE = /^[0-9A-Z]{15}$/;

// --- Firebase ID Token RS256 Verification (zero extra npm dependencies) ---
let cachedGoogleCerts = { certs: null, expiresAt: 0 };

async function getGooglePublicCerts() {
  if (cachedGoogleCerts.certs && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!resp.ok) {
    throw new Error('Failed to fetch Google Firebase public keys');
  }
  const certs = await resp.json();
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

function decodeBase64UrlJson(segment) {
  const str = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(str);
}

async function verifyFirebaseAuth(req) {
  // Use X-Firebase-Token (or body.idToken) because Zoho Catalyst's ZGS edge gateway
  // intercepts Authorization: Bearer headers expecting a Zoho OAuth token.
  const headerToken = String(req.headers['x-firebase-token'] || '').trim();
  const bodyToken = String(req.body?.idToken || '').trim();
  const authHeader = String(req.headers.authorization || '');
  const bearerMatch = authHeader.match(/^Bearer\s+([A-Za-z0-9._-]+)$/);
  const token = headerToken || bodyToken || (bearerMatch ? bearerMatch[1] : '');
  if (!token || !/^[A-Za-z0-9._-]+$/.test(token)) {
    const err = new Error('Missing Firebase authentication token');
    err.status = 401;
    throw err;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    const err = new Error('Malformed Firebase ID token');
    err.status = 401;
    throw err;
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    const err = new Error('Invalid Firebase ID token encoding');
    err.status = 401;
    throw err;
  }
  if (header.alg !== 'RS256' || !header.kid) {
    const err = new Error('Unsupported Firebase token algorithm');
    err.status = 401;
    throw err;
  }
  const certs = await getGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    const err = new Error('Unknown Firebase signing key');
    err.status = 401;
    throw err;
  }
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigValid = verifier.verify(cert, Buffer.from(signatureB64, 'base64url'));
  if (!sigValid) {
    const err = new Error('Invalid Firebase token signature');
    err.status = 401;
    throw err;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== expectedIss) {
    const err = new Error('Firebase token project mismatch');
    err.status = 401;
    throw err;
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    const err = new Error('Firebase token expired');
    err.status = 401;
    throw err;
  }
  if (typeof payload.iat === 'number' && payload.iat > nowSec + 120) {
    const err = new Error('Firebase token issued in the future');
    err.status = 401;
    throw err;
  }
  const uid = String(payload.sub || '').trim();
  if (!SAFE_UID_RE.test(uid)) {
    const err = new Error('Invalid Firebase user ID');
    err.status = 401;
    throw err;
  }
  return { uid, email: String(payload.email || '') };
}

const escapeZcql = (val) => String(val ?? '').replace(/\\/g, '').replace(/'/g, "''");

async function zcqlSelectAll(zcql, sqlWithoutLimit, tableName) {
  const all = [];
  let offset = 1;
  const pageSize = 300;
  for (let page = 0; page < 20; page++) {
    const rows = await zcql.executeZCQLQuery(`${sqlWithoutLimit} LIMIT ${offset}, ${pageSize}`);
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      all.push(r[tableName] || r);
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

function initCatalystAdmin(req) {
  if (!catalystSdk) {
    const err = new Error('Catalyst Data Store SDK not loaded');
    err.status = 500;
    throw err;
  }
  return catalystSdk.initialize(req, { scope: 'admin' });
}

function parseJsonSafe(str, fallback) {
  if (!str) return fallback;
  if (typeof str === 'object') return str;
  try { return JSON.parse(str); } catch { return fallback; }
}

function buildSlimCompanyDetails(company) {
  const details = { ...(company.details || {}), original_id: company.id };
  let serialized = JSON.stringify(details);
  if (serialized.length > 9000) {
    if (typeof details.logo === 'string' && details.logo.startsWith('data:')) {
      details.logo = '';
    }
    if (typeof details.signature === 'string' && details.signature.startsWith('data:')) {
      details.signature = '';
    }
    serialized = JSON.stringify(details);
  }
  if (serialized.length > 9500) {
    serialized = JSON.stringify({
      name: details.name || '',
      gstin: details.gstin || '',
      email: details.email || '',
      phone: details.phone || '',
      state: details.state || '',
      original_id: company.id
    });
  }
  return serialized;
}

function parseVersionTs(version) {
  const prefix = String(version || '').split('_')[0];
  const n = Number(prefix);
  return Number.isFinite(n) ? n : 0;
}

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

// --- Authenticated Cloud Workspace Sync (Zoho Catalyst Data Store) ---
app.post('/workspace/load', async (req, res) => {
  try {
    const { uid } = await verifyFirebaseAuth(req);
    const catalystApp = initCatalystAdmin(req);
    const zcql = catalystApp.zcql();

    const safeUid = escapeZcql(uid);
    const chunks = await zcqlSelectAll(
      zcql,
      `SELECT ROWID, company_id, chunk_index, sync_version, payload FROM workspace_chunks WHERE owner_id = '${safeUid}'`,
      'workspace_chunks'
    );

    if (chunks.length === 0) {
      return res.status(200).json({ ok: true, uid, companies: [] });
    }

    // Group chunks by company_id and pick the newest complete sync_version
    const byCompany = new Map();
    for (const ch of chunks) {
      const cid = String(ch.company_id || '');
      if (!cid) continue;
      if (!byCompany.has(cid)) byCompany.set(cid, new Map());
      const verMap = byCompany.get(cid);
      const ver = String(ch.sync_version || '0');
      if (!verMap.has(ver)) verMap.set(ver, []);
      verMap.get(ver).push(ch);
    }

    const companies = [];
    for (const [, verMap] of byCompany.entries()) {
      const sortedVersions = Array.from(verMap.keys()).sort((a, b) => parseVersionTs(b) - parseVersionTs(a));
      for (const ver of sortedVersions) {
        const ordered = verMap.get(ver).sort((a, b) => Number(a.chunk_index) - Number(b.chunk_index));
        const joined = ordered.map((c) => String(c.payload || '')).join('');
        try {
          const parsed = JSON.parse(joined);
          if (parsed && typeof parsed === 'object' && parsed.id && parsed.details) {
            companies.push({ ...parsed, ownerId: uid });
            break;
          }
        } catch {
          // Fall back to previous intact version if newest write was interrupted
        }
      }
    }

    return res.status(200).json({ ok: true, uid, companies });
  } catch (err) {
    const status = err.status || 500;
    console.error('[workspace/load]', status, err.message);
    return res.status(status).json({ ok: false, error: err.message || 'Failed to load workspace' });
  }
});

app.post('/workspace/save', async (req, res) => {
  try {
    const { uid } = await verifyFirebaseAuth(req);
    const incomingCompanies = req.body?.companies;
    if (!Array.isArray(incomingCompanies)) {
      return res.status(400).json({ ok: false, error: 'companies array is required' });
    }
    if (incomingCompanies.length === 0) {
      return res.status(200).json({ ok: true, saved: 0 });
    }
    if (incomingCompanies.length > 25) {
      return res.status(400).json({ ok: false, error: 'Too many companies in single sync' });
    }

    const catalystApp = initCatalystAdmin(req);
    const zcql = catalystApp.zcql();
    const companiesTable = catalystApp.datastore().table('companies');
    const chunksTable = catalystApp.datastore().table('workspace_chunks');
    const safeUid = escapeZcql(uid);

    // Fetch existing companies rows for this owner
    const existingOwnerRows = await zcqlSelectAll(
      zcql,
      `SELECT ROWID, owner_id, gstin, details FROM companies WHERE owner_id = '${safeUid}'`,
      'companies'
    );
    const ownerRowByOriginalId = new Map();
    for (const r of existingOwnerRows) {
      const d = parseJsonSafe(r.details, {});
      if (d.original_id) ownerRowByOriginalId.set(String(d.original_id), r);
      ownerRowByOriginalId.set(`comp_${r.ROWID}`, r);
    }

    // 1. Validate global GSTIN uniqueness before writing anything
    for (const company of incomingCompanies) {
      if (!company || typeof company !== 'object' || !company.id || !SAFE_ID_RE.test(String(company.id))) {
        return res.status(400).json({ ok: false, error: 'Invalid company identifier' });
      }
      const rawGstin = String(company.details?.gstin || '').trim().toUpperCase();
      if (rawGstin && GSTIN_RE.test(rawGstin)) {
        const safeGstin = escapeZcql(rawGstin);
        const gstMatches = await zcql.executeZCQLQuery(
          `SELECT ROWID, owner_id FROM companies WHERE gstin = '${safeGstin}' LIMIT 5`
        );
        for (const m of gstMatches || []) {
          const row = m.companies || m;
          if (row.owner_id && row.owner_id !== uid) {
            return res.status(409).json({
              ok: false,
              code: 'GSTIN_ALREADY_EXISTS',
              error: `GSTIN ${rawGstin} is already registered to another InvoiceProIn account.`
            });
          }
        }
      }
    }

    const syncedAt = new Date().toISOString();
    let savedCount = 0;

    for (const rawCompany of incomingCompanies) {
      const companyId = String(rawCompany.id);
      const company = { ...rawCompany, ownerId: uid };
      const rawGstin = String(company.details?.gstin || '').trim().toUpperCase();
      const normalizedGstin = rawGstin && GSTIN_RE.test(rawGstin) ? rawGstin : null;

      // 2. Keep slim companies index row in sync (enforces global unique GSTIN in DB)
      const existingRow = ownerRowByOriginalId.get(companyId);
      const slimDetails = buildSlimCompanyDetails(company);
      const subStr = JSON.stringify(company.subscription || { plan: 'free', status: 'active', invoiceCount: 0, invoiceLimit: 5, addonInvoices: 0 }).slice(0, 9500);

      try {
        if (existingRow) {
          await companiesTable.updateRow({
            ROWID: existingRow.ROWID,
            owner_id: uid,
            gstin: normalizedGstin,
            details: slimDetails,
            subscription: subStr
          });
        } else {
          await companiesTable.insertRow({
            owner_id: uid,
            gstin: normalizedGstin,
            details: slimDetails,
            subscription: subStr
          });
        }
      } catch (dbErr) {
        const msg = String(dbErr?.message || dbErr || '');
        if (/unique|duplicate/i.test(msg) && normalizedGstin) {
          return res.status(409).json({
            ok: false,
            code: 'GSTIN_ALREADY_EXISTS',
            error: `GSTIN ${normalizedGstin} is already registered to another InvoiceProIn account.`
          });
        }
        throw dbErr;
      }

      // 3. Write new atomic versioned workspace_chunks rows FIRST
      const fullJson = JSON.stringify(company);
      const newVersion = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const safeCompanyId = escapeZcql(companyId);

      const oldChunks = await zcqlSelectAll(
        zcql,
        `SELECT ROWID FROM workspace_chunks WHERE owner_id = '${safeUid}' AND company_id = '${safeCompanyId}'`,
        'workspace_chunks'
      );

      const newRows = [];
      for (let i = 0; i < fullJson.length; i += WORKSPACE_CHUNK_SIZE) {
        newRows.push({
          owner_id: uid,
          company_id: companyId,
          chunk_index: newRows.length,
          sync_version: newVersion,
          payload: fullJson.slice(i, i + WORKSPACE_CHUNK_SIZE)
        });
      }

      for (let b = 0; b < newRows.length; b += 100) {
        await chunksTable.insertRows(newRows.slice(b, b + 100));
      }

      // 4. Clean up superseded chunks ONLY AFTER new version succeeded
      const oldRowIds = oldChunks.map((r) => r.ROWID).filter(Boolean);
      for (let b = 0; b < oldRowIds.length; b += 100) {
        await chunksTable.deleteRows(oldRowIds.slice(b, b + 100)).catch(() => {});
      }

      savedCount++;
    }

    return res.status(200).json({ ok: true, uid, saved: savedCount, syncedAt });
  } catch (err) {
    const status = err.status || 500;
    console.error('[workspace/save]', status, err.message);
    return res.status(status).json({ ok: false, error: err.message || 'Failed to save workspace' });
  }
});

app.post('/workspace/upload-asset', async (req, res) => {
  try {
    const { uid } = await verifyFirebaseAuth(req);
    const { path: rawPath, contentType, base64Data } = req.body || {};
    const allowedMime = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']);
    const mime = String(contentType || '').toLowerCase().trim();
    if (!allowedMime.has(mime)) {
      return res.status(400).json({ ok: false, error: 'Unsupported image type. Use PNG, JPG, WebP, or GIF.' });
    }
    if (!base64Data || typeof base64Data !== 'string') {
      return res.status(400).json({ ok: false, error: 'Missing image data' });
    }
    // Strip optional data URL prefix
    const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 2.5 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'Image must be smaller than 2 MB.' });
    }

    // Strict sanitized object key scoped to verified Firebase user
    const sanitizedPath = String(rawPath || `uploads/${Date.now()}.png`)
      .replace(/^\/+/, '')
      .replace(/\.\./g, '')
      .replace(/[^a-zA-Z0-9/_.-]/g, '_');
    const objectKey = `users/${uid}/${sanitizedPath}`.slice(0, 200);

    const catalystApp = initCatalystAdmin(req);
    const bucket = catalystApp.stratus().bucket(STRATUS_BUCKET);
    await bucket.putObject(objectKey, buffer, {
      overwrite: true,
      contentType: mime
    });

    return res.status(200).json({
      ok: true,
      url: `${STRATUS_BUCKET_URL}/${objectKey}`,
      key: objectKey
    });
  } catch (err) {
    const status = err.status || 500;
    console.error('[workspace/upload-asset]', status, err.message);
    return res.status(status).json({ ok: false, error: err.message || 'Failed to upload image' });
  }
});

app.post('/workspace/delete-company', async (req, res) => {
  try {
    const { uid } = await verifyFirebaseAuth(req);
    const companyId = String(req.body?.companyId || '').trim();
    if (!SAFE_ID_RE.test(companyId)) {
      return res.status(400).json({ ok: false, error: 'Invalid companyId' });
    }
    const catalystApp = initCatalystAdmin(req);
    const zcql = catalystApp.zcql();
    const safeUid = escapeZcql(uid);
    const safeCompanyId = escapeZcql(companyId);

    const oldChunks = await zcqlSelectAll(
      zcql,
      `SELECT ROWID FROM workspace_chunks WHERE owner_id = '${safeUid}' AND company_id = '${safeCompanyId}'`,
      'workspace_chunks'
    );
    const chunkIds = oldChunks.map((r) => r.ROWID).filter(Boolean);
    for (let b = 0; b < chunkIds.length; b += 100) {
      await catalystApp.datastore().table('workspace_chunks').deleteRows(chunkIds.slice(b, b + 100));
    }

    const ownerRows = await zcqlSelectAll(
      zcql,
      `SELECT ROWID, details FROM companies WHERE owner_id = '${safeUid}'`,
      'companies'
    );
    for (const r of ownerRows) {
      const d = parseJsonSafe(r.details, {});
      if (String(d.original_id || '') === companyId || `comp_${r.ROWID}` === companyId) {
        await catalystApp.datastore().table('companies').deleteRow(r.ROWID).catch(() => {});
      }
    }

    return res.status(200).json({ ok: true, deleted: companyId });
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ ok: false, error: err.message || 'Failed to delete company' });
  }
});

// Root / health check
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'cashfree_api',
    environment: CASHFREE_ENV,
    appIdConfigured: Boolean(CASHFREE_APP_ID),
    emailConfigured: Boolean(RESEND_API_KEY),
    cloudSyncConfigured: Boolean(catalystSdk)
  });
});

// Export handler supporting both (req, res) and legacy (catalystApp, context, req, res) signatures
module.exports = (param1, param2, param3, param4) => {
  if (param3 && param4 && typeof param3.pipe === 'function') {
    return app(param3, param4);
  }
  return app(param1, param2);
};
