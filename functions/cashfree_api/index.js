const express = require('express');
const crypto = require('crypto');
let catalystSdk = null;
try {
  catalystSdk = require('zcatalyst-sdk-node');
} catch (err) {
  console.warn('[cashfree_api] zcatalyst-sdk-node unavailable:', err.message);
}

const app = express();
app.disable('x-powered-by');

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

const ALLOWED_ORIGINS = new Set([
  'https://www.invoiceproin.com',
  'https://invoiceproin.com',
  'https://invoicein.onslate.in',
]);
const PUBLIC_WEBHOOK_URL =
  process.env.CASHFREE_WEBHOOK_URL ||
  'https://invoicepro-60091577554.catalystserverless.in/server/cashfree_api/webhook';

const DEFAULT_SUBSCRIPTION = {
  plan: 'free',
  status: 'active',
  invoiceCount: 0,
  invoiceLimit: 5,
  addonInvoices: 0,
};

// Lightweight sliding-window rate limiter (defense-in-depth alongside gateway throttling)
const rateBuckets = new Map();
function rateLimit(name, maxRequests, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    const rawIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    const key = `${name}:${rawIp}`;
    let timestamps = rateBuckets.get(key);
    if (!timestamps) {
      timestamps = [];
      rateBuckets.set(key, timestamps);
    }
    while (timestamps.length > 0 && now - timestamps[0] > windowMs) {
      timestamps.shift();
    }
    if (timestamps.length >= maxRequests) {
      return res.status(429).json({ ok: false, error: 'Too many requests. Please wait a moment and try again.' });
    }
    timestamps.push(now);
    if (rateBuckets.size > 2000) {
      for (const [k, list] of rateBuckets.entries()) {
        if (list.length === 0 || now - list[list.length - 1] > windowMs) {
          rateBuckets.delete(k);
        }
      }
    }
    next();
  };
}

// Strict magic-byte validator for uploaded raster images (SVG intentionally blocked to prevent XSS)
function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  const header6 = buffer.slice(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return { mime: 'image/gif', ext: 'gif' };
  }
  if (
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

async function fetchCashfreeOrder(orderId) {
  const cfRes = await fetch(`${BASE_URL}/orders/${encodeURIComponent(orderId)}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'x-api-version': '2026-01-01',
      'x-client-id': CASHFREE_APP_ID,
      'x-client-secret': CASHFREE_SECRET_KEY,
    },
  });
  const data = await cfRes.json().catch(() => ({}));
  return { ok: cfRes.ok, status: cfRes.status, data };
}

async function loadLatestCompanySnapshot(zcql, uid, companyId) {
  const safeUid = escapeZcql(uid);
  const safeCompanyId = escapeZcql(companyId);
  const chunks = await zcqlSelectAll(
    zcql,
    `SELECT ROWID, chunk_index, sync_version, payload FROM workspace_chunks WHERE owner_id = '${safeUid}' AND company_id = '${safeCompanyId}'`,
    'workspace_chunks'
  );
  if (chunks.length === 0) return null;
  const verMap = new Map();
  for (const ch of chunks) {
    const ver = String(ch.sync_version || '0');
    if (!verMap.has(ver)) verMap.set(ver, []);
    verMap.get(ver).push(ch);
  }
  const sortedVersions = Array.from(verMap.keys()).sort((a, b) => parseVersionTs(b) - parseVersionTs(a));
  for (const ver of sortedVersions) {
    const ordered = verMap.get(ver).sort((a, b) => Number(a.chunk_index) - Number(b.chunk_index));
    const joined = ordered.map((c) => String(c.payload || '')).join('');
    try {
      const parsed = JSON.parse(joined);
      if (parsed && typeof parsed === 'object' && parsed.id && parsed.details) {
        return { ...parsed, ownerId: uid };
      }
    } catch {
      // Try previous intact version
    }
  }
  return null;
}

async function writeCompanyChunkSnapshot(zcql, chunksTable, uid, company) {
  const companyId = String(company.id);
  const safeUid = escapeZcql(uid);
  const safeCompanyId = escapeZcql(companyId);
  const fullJson = JSON.stringify({ ...company, ownerId: uid });
  const newVersion = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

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
      payload: fullJson.slice(i, i + WORKSPACE_CHUNK_SIZE),
    });
  }

  for (let b = 0; b < newRows.length; b += 100) {
    await chunksTable.insertRows(newRows.slice(b, b + 100));
  }

  const oldRowIds = oldChunks.map((r) => r.ROWID).filter(Boolean);
  for (let b = 0; b < oldRowIds.length; b += 100) {
    await chunksTable.deleteRows(oldRowIds.slice(b, b + 100)).catch(() => {});
  }
}

function buildPaymentReceiptHtml({ customerName, orderId, planName, invoiceLimit, validUntil, amount }) {
  const safeName = escapeHtml(customerName || 'Valued Customer');
  const safePlanName = escapeHtml(planName || 'Subscription Plan');
  const safeAmount = Number(amount || 0).toFixed(2);
  const safeOrderId = escapeHtml(orderId || 'N/A');
  const safeLimit = Number(invoiceLimit || 0);
  const safeValidUntil = validUntil
    ? escapeHtml(new Date(validUntil).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }))
    : 'Active on current paid plan';
  return `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
      <div style="display:inline-block;padding:4px 10px;background:#dcfce7;color:#166534;border-radius:999px;font-size:12px;font-weight:600;margin-bottom:12px;">PAYMENT CONFIRMED</div>
      <h2 style="margin:0 0 8px;color:#0f172a;">Thank you for upgrading, ${safeName}!</h2>
      <p style="font-size:14px;color:#475569;margin:0 0 20px;">Here is your official payment receipt for InvoiceProIn.</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
        <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Order ID</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${safeOrderId}</td></tr>
        <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Plan</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${safePlanName}</td></tr>
        <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Invoice Credits</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${safeLimit} invoices</td></tr>
        <tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;">Valid Until</td><td style="padding:8px 0;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${safeValidUntil}</td></tr>
        <tr><td style="padding:10px 0;color:#0f172a;font-weight:700;">Amount Paid</td><td style="padding:10px 0;text-align:right;color:#4f46e5;font-weight:700;font-size:16px;">₹${safeAmount}</td></tr>
      </table>
      <a href="https://www.invoiceproin.com" style="display:inline-block;padding:10px 18px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Go to Dashboard →</a>
      <p style="font-size:12px;color:#64748b;margin-top:24px;">Questions about your invoice? Reply to billing@invoiceproin.com or contact support@invoiceproin.com.</p>
    </div>`;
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

// Create Cashfree Order (Authenticated + Rate-Limited + Server-authoritative pricing)
app.post('/create-order', rateLimit('create-order', 12, 10 * 60 * 1000), async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuth(req);
    if (!CASHFREE_APP_ID || !CASHFREE_SECRET_KEY) {
      return res.status(500).json({ error: 'Cashfree credentials are not configured on server' });
    }

    const { plan_id, order_id, customer_details } = req.body || {};
    const plan = OFFICIAL_PLANS[plan_id];
    if (!plan) {
      return res.status(400).json({ error: 'Invalid or unsupported plan_id' });
    }

    const cleanId = (order_id || `order_sub_${plan.id}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 50);
    const cleanCustomerId = String(authUser.uid || customer_details?.customer_id || 'cust_user').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
    const cleanPhone = String(customer_details?.customer_phone || '9999999999').replace(/[^0-9]/g, '').slice(-10) || '9999999999';
    const customerEmail = (authUser.email && EMAIL_RE.test(authUser.email))
      ? authUser.email
      : (customer_details?.customer_email && EMAIL_RE.test(String(customer_details.customer_email)))
      ? String(customer_details.customer_email).trim()
      : 'billing@invoiceproin.com';

    // Strict allowlist for return_url origin (prevents spoofed Origin open redirect)
    const rawOrigin = String(req.headers.origin || '').replace(/\/+$/, '');
    const origin = ALLOWED_ORIGINS.has(rawOrigin) ? rawOrigin : 'https://www.invoiceproin.com';
    const returnUrl = `${origin}/?order_id=${encodeURIComponent(cleanId)}`;

    const payload = {
      order_id: cleanId,
      order_amount: plan.amount,
      order_currency: 'INR',
      customer_details: {
        customer_id: cleanCustomerId,
        customer_name: String(customer_details?.customer_name || 'Valued Customer').slice(0, 100),
        customer_email: customerEmail,
        customer_phone: cleanPhone
      },
      order_meta: {
        return_url: returnUrl,
        notify_url: PUBLIC_WEBHOOK_URL
      },
      order_tags: {
        plan_id: plan.id,
        uid: authUser.uid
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
    const status = err.status || 500;
    console.error('Error creating Cashfree order:', err.message);
    return res.status(status).json({ error: err.message || 'Failed to create order' });
  }
});

// Verify Cashfree Order (Authenticated + Rate-Limited; returns authoritative status & plan_id)
app.get('/verify-order/:order_id', rateLimit('verify-order', 30, 5 * 60 * 1000), async (req, res) => {
  try {
    await verifyFirebaseAuth(req);
    const { order_id } = req.params;
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(order_id)) {
      return res.status(400).json({ error: 'Invalid order_id format' });
    }
    const { ok, status, data } = await fetchCashfreeOrder(order_id);
    if (!ok) {
      return res.status(status).json(data);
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
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Failed to verify order' });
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

// Transactional Email Endpoint (Authenticated + Rate-Limited + Resend REST API)
// NOTE: Official payment_receipt emails are dispatched strictly server-side from
// POST /workspace/activate-subscription after verifying a real Cashfree PAID order.
app.post('/send-email', rateLimit('send-email', 10, 10 * 60 * 1000), async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuth(req);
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
      // Only allow welcome emails to the signed-in user's own verified email
      if (!authUser.email || recipient.toLowerCase() !== authUser.email.toLowerCase()) {
        return res.status(403).json({ error: 'Welcome email can only be sent to your own account email.' });
      }
      const name = escapeHtml(String(data.userName || 'there').slice(0, 100));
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
    } else if (type === 'invoice_share') {
      from = 'InvoiceProIn <billing@invoiceproin.com>';
      const companyName = escapeHtml(String(data.companyName || 'Business').slice(0, 120));
      const clientName = escapeHtml(String(data.clientName || 'Valued Client').slice(0, 120));
      const docTitle = escapeHtml(String(data.documentTitle || 'Tax Invoice').slice(0, 60));
      const invNum = escapeHtml(String(data.invoiceNumber || '').slice(0, 40));
      const issueDate = escapeHtml(String(data.issueDate || '').slice(0, 30));
      const dueDate = escapeHtml(String(data.dueDate || '').slice(0, 30));
      const grandTotal = Number(data.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const balanceDue = Number(data.balanceDue ?? data.grandTotal ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const upiId = data.upiId ? escapeHtml(String(data.upiId).slice(0, 80)) : '';
      if (data.companyEmail && EMAIL_RE.test(String(data.companyEmail))) {
        replyTo = String(data.companyEmail).trim();
      } else if (authUser.email && EMAIL_RE.test(authUser.email)) {
        replyTo = authUser.email;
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
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Email dispatch error' });
  }
});

// --- Authenticated Cloud Workspace Sync (Zoho Catalyst Data Store) ---
app.post('/workspace/load', rateLimit('workspace-load', 60, 5 * 60 * 1000), async (req, res) => {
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

app.post('/workspace/save', rateLimit('workspace-save', 60, 5 * 60 * 1000), async (req, res) => {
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
      `SELECT ROWID, owner_id, gstin, details, subscription FROM companies WHERE owner_id = '${safeUid}'`,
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
    const authoritativeSubscriptions = {};

    for (const rawCompany of incomingCompanies) {
      const companyId = String(rawCompany.id);
      const rawGstin = String(rawCompany.details?.gstin || '').trim().toUpperCase();
      const normalizedGstin = rawGstin && GSTIN_RE.test(rawGstin) ? rawGstin : null;

      // 2. Enforce server-authoritative subscription state (clients cannot self-upgrade or mint credits)
      const existingRow = ownerRowByOriginalId.get(companyId);
      const serverSub = existingRow
        ? parseJsonSafe(existingRow.subscription, { ...DEFAULT_SUBSCRIPTION })
        : { ...DEFAULT_SUBSCRIPTION };

      const incomingCount = Number(rawCompany.subscription?.invoiceCount);
      const actualInvoicesLen = Array.isArray(rawCompany.invoices) ? rawCompany.invoices.length : 0;
      const safeInvoiceCount = Math.max(
        Number(serverSub.invoiceCount) || 0,
        Number.isFinite(incomingCount) && incomingCount >= 0 ? Math.floor(incomingCount) : 0,
        actualInvoicesLen
      );

      const incomingAddon = Number(rawCompany.subscription?.addonInvoices);
      const serverAddon = Math.max(0, Number(serverSub.addonInvoices) || 0);
      // Allow client to decrement add-on usage on invoice creation, NEVER increase above server balance
      const safeAddonInvoices = Number.isFinite(incomingAddon)
        ? Math.min(serverAddon, Math.max(0, Math.floor(incomingAddon)))
        : serverAddon;

      const authoritativeSub = {
        plan: ['free', 'basic', 'standard', 'premium'].includes(serverSub.plan) ? serverSub.plan : 'free',
        status: ['active', 'cancelled', 'canceled', 'expired'].includes(serverSub.status) ? serverSub.status : 'active',
        invoiceCount: safeInvoiceCount,
        invoiceLimit: Math.max(5, Number(serverSub.invoiceLimit) || 5),
        addonInvoices: safeAddonInvoices,
        ...(serverSub.currentPeriodEnd ? { currentPeriodEnd: serverSub.currentPeriodEnd } : {}),
        ...(serverSub.lastOrderId ? { lastOrderId: serverSub.lastOrderId } : {}),
        ...(Array.isArray(serverSub.processedOrderIds) ? { processedOrderIds: serverSub.processedOrderIds.slice(-50) } : {}),
      };
      authoritativeSubscriptions[companyId] = authoritativeSub;

      const company = { ...rawCompany, ownerId: uid, subscription: authoritativeSub };

      // 3. Keep slim companies index row in sync (enforces global unique GSTIN in DB)
      const slimDetails = buildSlimCompanyDetails(company);
      const subStr = JSON.stringify(authoritativeSub).slice(0, 9500);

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

      // 4. Write new atomic versioned workspace_chunks rows and prune old ones
      await writeCompanyChunkSnapshot(zcql, chunksTable, uid, company);
      savedCount++;
    }

    return res.status(200).json({ ok: true, uid, saved: savedCount, syncedAt, subscriptions: authoritativeSubscriptions });
  } catch (err) {
    const status = err.status || 500;
    console.error('[workspace/save]', status, err.message);
    return res.status(status).json({ ok: false, error: err.message || 'Failed to save workspace' });
  }
});

// Server-authoritative subscription & add-on activation (verifies Cashfree PAID order + replay lock)
app.post('/workspace/activate-subscription', rateLimit('activate-sub', 20, 10 * 60 * 1000), async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuth(req);
    const { companyId, orderId } = req.body || {};
    const cleanCompanyId = String(companyId || '').trim();
    const cleanOrderId = String(orderId || '').trim();

    if (!SAFE_ID_RE.test(cleanCompanyId)) {
      return res.status(400).json({ ok: false, error: 'Invalid companyId' });
    }
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(cleanOrderId)) {
      return res.status(400).json({ ok: false, error: 'Invalid orderId format' });
    }
    if (!CASHFREE_APP_ID || !CASHFREE_SECRET_KEY) {
      return res.status(500).json({ ok: false, error: 'Payment gateway not configured' });
    }

    // 1. Verify order directly with Cashfree API
    const cf = await fetchCashfreeOrder(cleanOrderId);
    if (!cf.ok) {
      return res.status(cf.status || 400).json({ ok: false, error: 'Could not verify payment order with Cashfree.' });
    }
    const orderData = cf.data || {};
    if (orderData.order_status !== 'PAID') {
      return res.status(402).json({
        ok: false,
        orderStatus: String(orderData.order_status || 'PENDING'),
        error: `Payment status is ${orderData.order_status || 'PENDING'}. Plan was not upgraded.`,
      });
    }

    const planId = orderData.order_tags?.plan_id || null;
    const plan = planId ? OFFICIAL_PLANS[planId] : null;
    if (!plan) {
      return res.status(400).json({ ok: false, error: 'Order is missing a valid subscription plan tag.' });
    }
    if (Number(orderData.order_amount) < plan.amount) {
      return res.status(402).json({ ok: false, error: 'Paid amount does not match official plan price.' });
    }
    // If the order was tagged with a Firebase UID, ensure only that user can redeem it
    if (orderData.order_tags?.uid && orderData.order_tags.uid !== authUser.uid) {
      return res.status(403).json({ ok: false, error: 'This payment order belongs to a different account.' });
    }

    const catalystApp = initCatalystAdmin(req);
    const zcql = catalystApp.zcql();
    const companiesTable = catalystApp.datastore().table('companies');
    const chunksTable = catalystApp.datastore().table('workspace_chunks');
    const safeUid = escapeZcql(authUser.uid);

    // 2. Load all owner companies rows to enforce replay protection across ALL workspaces of this user
    const ownerRows = await zcqlSelectAll(
      zcql,
      `SELECT ROWID, owner_id, gstin, details, subscription FROM companies WHERE owner_id = '${safeUid}'`,
      'companies'
    );
    let targetRow = null;
    for (const r of ownerRows) {
      const sub = parseJsonSafe(r.subscription, {});
      if (sub.lastOrderId === cleanOrderId || (Array.isArray(sub.processedOrderIds) && sub.processedOrderIds.includes(cleanOrderId))) {
        return res.status(409).json({
          ok: false,
          code: 'ORDER_ALREADY_APPLIED',
          error: 'This payment order has already been applied to your account.',
        });
      }
      const d = parseJsonSafe(r.details, {});
      if (String(d.original_id || '') === cleanCompanyId || `comp_${r.ROWID}` === cleanCompanyId) {
        targetRow = r;
      }
    }

    if (!targetRow) {
      return res.status(404).json({ ok: false, error: 'Workspace not found. Please save your company profile first.' });
    }

    const currentSub = parseJsonSafe(targetRow.subscription, { ...DEFAULT_SUBSCRIPTION });
    const updatedProcessedIds = [
      ...(Array.isArray(currentSub.processedOrderIds) ? currentSub.processedOrderIds : []),
      cleanOrderId,
    ].slice(-50);

    const isAddon = plan.months === 0;
    const now = new Date();
    const existingPeriodEnd = currentSub.currentPeriodEnd ? new Date(currentSub.currentPeriodEnd) : null;
    const hasActivePaidPlan =
      currentSub.plan &&
      currentSub.plan !== 'free' &&
      existingPeriodEnd &&
      !isNaN(existingPeriodEnd.getTime()) &&
      existingPeriodEnd.getTime() > now.getTime();

    if (isAddon && !hasActivePaidPlan) {
      return res.status(400).json({
        ok: false,
        error: 'Add-on packs require an active paid plan. Your payment will be applied once an active plan is enabled — please contact support@invoiceproin.com.',
      });
    }

    let updatedSub;
    let validUntilIso;
    let displayPlanName;
    let receiptCredits;

    if (isAddon) {
      const newAddonTotal = Math.max(0, Number(currentSub.addonInvoices) || 0) + plan.invoiceLimit;
      updatedSub = {
        ...currentSub,
        addonInvoices: newAddonTotal,
        lastOrderId: cleanOrderId,
        processedOrderIds: updatedProcessedIds,
      };
      displayPlanName = `${plan.name} (Rollover on Active Plan)`;
      receiptCredits = newAddonTotal;
      validUntilIso = currentSub.currentPeriodEnd;
    } else {
      const endDate = new Date();
      endDate.setMonth(endDate.getMonth() + plan.months);
      validUntilIso = endDate.toISOString();
      updatedSub = {
        plan: plan.id,
        status: 'active',
        invoiceCount: Math.max(0, Number(currentSub.invoiceCount) || 0),
        invoiceLimit: plan.invoiceLimit,
        addonInvoices: Math.max(0, Number(currentSub.addonInvoices) || 0),
        currentPeriodEnd: validUntilIso,
        lastOrderId: cleanOrderId,
        processedOrderIds: updatedProcessedIds,
      };
      const billingPeriodLabel = plan.months === 1 ? 'monthly' : plan.months === 3 ? 'quarterly' : 'yearly';
      displayPlanName = `${plan.name} (${billingPeriodLabel})`;
      receiptCredits = plan.invoiceLimit;
    }

    // 3. Persist authoritative subscription to BOTH companies table and workspace_chunks
    await companiesTable.updateRow({
      ROWID: targetRow.ROWID,
      subscription: JSON.stringify(updatedSub).slice(0, 9500),
    });

    const snapshot = await loadLatestCompanySnapshot(zcql, authUser.uid, cleanCompanyId);
    if (snapshot) {
      snapshot.subscription = updatedSub;
      await writeCompanyChunkSnapshot(zcql, chunksTable, authUser.uid, snapshot);
    }

    // 4. Send official verified payment receipt email server-side (fire-and-forget)
    const targetDetails = parseJsonSafe(targetRow.details, {});
    const receiptEmail = authUser.email || targetDetails.email;
    if (receiptEmail && EMAIL_RE.test(receiptEmail)) {
      sendViaResend({
        from: 'InvoiceProIn Billing <billing@invoiceproin.com>',
        to: receiptEmail,
        replyTo: 'billing@invoiceproin.com',
        subject: `Payment Receipt — ₹${Number(plan.amount).toFixed(2)} (${displayPlanName}) | InvoiceProIn`,
        html: buildPaymentReceiptHtml({
          customerName: targetDetails.name || 'Valued Customer',
          orderId: cleanOrderId,
          planName: displayPlanName,
          invoiceLimit: receiptCredits,
          validUntil: validUntilIso,
          amount: plan.amount,
        }),
      }).catch(() => {});
    }

    return res.status(200).json({
      ok: true,
      subscription: updatedSub,
      displayPlanName,
      amount: plan.amount,
      invoiceLimit: receiptCredits,
      validUntil: isAddon ? undefined : validUntilIso,
      orderId: cleanOrderId,
    });
  } catch (err) {
    const status = err.status || 500;
    console.error('[workspace/activate-subscription]', status, err.message);
    return res.status(status).json({ ok: false, error: err.message || 'Failed to activate subscription' });
  }
});

// Toggle cancel/reactivate on an existing active paid plan without permitting upgrades
app.post('/workspace/subscription-status', rateLimit('sub-status', 20, 10 * 60 * 1000), async (req, res) => {
  try {
    const { uid } = await verifyFirebaseAuth(req);
    const companyId = String(req.body?.companyId || '').trim();
    const desiredStatus = String(req.body?.status || '').trim();
    if (!SAFE_ID_RE.test(companyId) || !['active', 'cancelled'].includes(desiredStatus)) {
      return res.status(400).json({ ok: false, error: 'Invalid companyId or status' });
    }

    const catalystApp = initCatalystAdmin(req);
    const zcql = catalystApp.zcql();
    const companiesTable = catalystApp.datastore().table('companies');
    const chunksTable = catalystApp.datastore().table('workspace_chunks');
    const safeUid = escapeZcql(uid);

    const ownerRows = await zcqlSelectAll(
      zcql,
      `SELECT ROWID, details, subscription FROM companies WHERE owner_id = '${safeUid}'`,
      'companies'
    );
    const targetRow = ownerRows.find((r) => {
      const d = parseJsonSafe(r.details, {});
      return String(d.original_id || '') === companyId || `comp_${r.ROWID}` === companyId;
    });
    if (!targetRow) {
      return res.status(404).json({ ok: false, error: 'Workspace not found' });
    }

    const currentSub = parseJsonSafe(targetRow.subscription, { ...DEFAULT_SUBSCRIPTION });
    const periodEnd = currentSub.currentPeriodEnd ? new Date(currentSub.currentPeriodEnd) : null;
    if (!currentSub.plan || currentSub.plan === 'free' || !periodEnd || isNaN(periodEnd.getTime()) || periodEnd.getTime() <= Date.now()) {
      return res.status(400).json({ ok: false, error: 'No active paid subscription to update.' });
    }

    const updatedSub = { ...currentSub, status: desiredStatus };
    await companiesTable.updateRow({
      ROWID: targetRow.ROWID,
      subscription: JSON.stringify(updatedSub).slice(0, 9500),
    });

    const snapshot = await loadLatestCompanySnapshot(zcql, uid, companyId);
    if (snapshot) {
      snapshot.subscription = updatedSub;
      await writeCompanyChunkSnapshot(zcql, chunksTable, uid, snapshot);
    }

    return res.status(200).json({ ok: true, subscription: updatedSub });
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ ok: false, error: err.message || 'Failed to update subscription status' });
  }
});

app.post('/workspace/upload-asset', rateLimit('upload-asset', 20, 10 * 60 * 1000), async (req, res) => {
  try {
    const { uid } = await verifyFirebaseAuth(req);
    const { path: rawPath, contentType, base64Data } = req.body || {};
    // SVG intentionally excluded (stored XSS risk)
    const allowedMime = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    const declaredMime = String(contentType || '').toLowerCase().trim();
    if (!allowedMime.has(declaredMime)) {
      return res.status(400).json({ ok: false, error: 'Unsupported image type. Use PNG, JPG, WebP, or GIF.' });
    }
    if (!base64Data || typeof base64Data !== 'string') {
      return res.status(400).json({ ok: false, error: 'Missing image data' });
    }
    const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 2.5 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'Image must be smaller than 2 MB.' });
    }

    // Verify real binary magic bytes so disguised HTML/JS/SVG cannot be uploaded
    const detected = detectImageType(buffer);
    if (!detected) {
      return res.status(400).json({ ok: false, error: 'Invalid image file content. Upload a real PNG, JPG, WebP, or GIF.' });
    }

    // Strict allowlisted folder prefix & safe filename derived from verified magic bytes
    const rawFolder = String(rawPath || '').replace(/^\/+/, '').split('/')[0];
    const folder = rawFolder === 'signatures' ? 'signatures' : 'logos';
    const rawCompanySeg = String(rawPath || '').replace(/^\/+/, '').split('/')[1] || 'default';
    const safeCompanySeg = rawCompanySeg.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
    const objectKey = `users/${uid}/${folder}/${safeCompanySeg}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${detected.ext}`;

    const catalystApp = initCatalystAdmin(req);
    const bucket = catalystApp.stratus().bucket(STRATUS_BUCKET);
    await bucket.putObject(objectKey, buffer, {
      overwrite: true,
      contentType: detected.mime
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

app.post('/workspace/delete-company', rateLimit('delete-company', 10, 10 * 60 * 1000), async (req, res) => {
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

// Global error handler — never leak HTML stack traces or internal file paths
app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'Request payload is too large.' });
  }
  return res.status(err?.status || 500).json({ ok: false, error: 'Unexpected server error.' });
});

// Export handler supporting both (req, res) and legacy (catalystApp, context, req, res) signatures
module.exports = (param1, param2, param3, param4) => {
  if (param3 && param4 && typeof param3.pipe === 'function') {
    return app(param3, param4);
  }
  return app(param1, param2);
};
