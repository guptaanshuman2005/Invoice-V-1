import express from "express";
import crypto from "crypto";
import { createServer as createViteServer } from "vite";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
console.log("Starting server.ts...");

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
dotenv.config();

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per window
  message: { error: "Too many requests from this IP, please try again after 15 minutes" },
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false }
});

async function startServer() {
  console.log("In startServer()...");
  const app = express();
  const PORT = parseInt(process.env.PORT || "3000", 10);

  // Trust proxy for rate limiting behind reverse proxies
  app.set('trust proxy', 1);

  // Security headers
  app.use(helmet({
    contentSecurityPolicy: false, // Disable CSP for Vite dev server compatibility
  }));

  const allowedDevOrigins = new Set([
    process.env.APP_URL || '',
    'http://localhost:3000',
    'http://localhost:5173',
    'https://www.invoiceproin.com',
  ].filter(Boolean));
  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || allowedDevOrigins.has(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Firebase-Token"],
  }));

  // Use JSON parser with size limit & rawBody capture for Cashfree webhook HMAC verification
  app.use(express.json({
    limit: '100kb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    }
  }));

  // Apply rate limiting to all /api routes
  app.use("/api/", apiLimiter);

  // Cashfree PG Configuration (Never use VITE_ prefix for secret keys)
  const CASHFREE_APP_ID = process.env.CASHFREE_APP_ID || process.env.VITE_CASHFREE_APP_ID;
  const CASHFREE_SECRET_KEY = process.env.CASHFREE_SECRET_KEY;
  const CASHFREE_ENV = (process.env.CASHFREE_ENV || process.env.VITE_CASHFREE_ENV) === 'production' ? 'production' : 'sandbox';
  const CASHFREE_BASE_URL = CASHFREE_ENV === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';

  // Authoritative server-side plan catalog (NEVER trust order_amount from client)
  const OFFICIAL_PLANS: Record<string, { id: string; name: string; amount: number; invoiceLimit: number }> = {
    basic: { id: 'basic', name: 'Basic Monthly', amount: 49, invoiceLimit: 50 },
    standard: { id: 'standard', name: 'Standard Quarterly', amount: 129, invoiceLimit: 200 },
    premium: { id: 'premium', name: 'Premium Annual', amount: 399, invoiceLimit: 1000 },
    addon_50: { id: 'addon_50', name: 'Add-on 50 Invoices', amount: 29, invoiceLimit: 50 },
    addon_200: { id: 'addon_200', name: 'Add-on 200 Invoices', amount: 89, invoiceLimit: 200 },
    addon_500: { id: 'addon_500', name: 'Add-on 500 Invoices', amount: 199, invoiceLimit: 500 },
  };

  // Cashfree: Create Order (S2S with 2026-01-01 API & server-authoritative pricing)
  app.post("/api/cashfree/create-order", async (req, res) => {
    try {
      const { plan_id, order_id, customer_details } = req.body;
      if (!CASHFREE_APP_ID || !CASHFREE_SECRET_KEY) {
        return res.status(500).json({ error: "Cashfree credentials are not configured on server" });
      }
      const plan = OFFICIAL_PLANS[plan_id];
      if (!plan) {
        return res.status(400).json({ error: "Invalid or unsupported plan_id" });
      }

      const cleanOrderId = (order_id || `order_sub_${plan.id}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 50);
      const origin = (req.headers.origin || 'http://localhost:3000').replace(/\/+$/, '');

      const payload = {
        order_id: cleanOrderId,
        order_amount: plan.amount,
        order_currency: "INR",
        customer_details: {
          customer_id: (customer_details?.customer_id || "cust_guest").replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50),
          customer_name: customer_details?.customer_name || "Valued Customer",
          customer_email: customer_details?.customer_email || "customer@example.com",
          customer_phone: (customer_details?.customer_phone || "9999999999").replace(/[^0-9]/g, '').slice(-10) || "9999999999",
        },
        order_meta: {
          return_url: `${origin}/?order_id=${encodeURIComponent(cleanOrderId)}`,
          notify_url: `${origin}/api/cashfree/webhook`,
        },
        order_tags: {
          plan_id: plan.id,
        },
        order_note: `InvoiceProIn ${plan.name} (${plan.invoiceLimit} invoices)`,
      };

      const cfRes = await fetch(`${CASHFREE_BASE_URL}/orders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-version": "2026-01-01",
          "x-client-id": CASHFREE_APP_ID,
          "x-client-secret": CASHFREE_SECRET_KEY,
        },
        body: JSON.stringify(payload),
      });

      const data = await cfRes.json();
      if (!cfRes.ok) {
        return res.status(cfRes.status).json(data);
      }

      const planId = data.order_tags?.plan_id || null;
      const expectedPlan = planId ? OFFICIAL_PLANS[planId] : null;
      const amountMatches = expectedPlan ? Number(data.order_amount) >= expectedPlan.amount : true;

      return res.json({
        ...data,
        verified_paid: data.order_status === 'PAID' && amountMatches,
        plan_id: planId,
      });
    } catch (err: any) {
      console.error("[Cashfree Create Order Error]", err);
      return res.status(500).json({ error: err.message || "Failed to create Cashfree order" });
    }
  });

  // Cashfree: Verify Order Status
  app.get("/api/cashfree/verify-order/:order_id", async (req, res) => {
    try {
      const { order_id } = req.params;
      if (!/^[a-zA-Z0-9_-]{1,50}$/.test(order_id)) {
        return res.status(400).json({ error: "Invalid order_id format" });
      }
      if (!CASHFREE_APP_ID || !CASHFREE_SECRET_KEY) {
        return res.status(500).json({ error: "Cashfree credentials are not configured on server" });
      }

      const cfRes = await fetch(`${CASHFREE_BASE_URL}/orders/${encodeURIComponent(order_id)}`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "x-api-version": "2026-01-01",
          "x-client-id": CASHFREE_APP_ID,
          "x-client-secret": CASHFREE_SECRET_KEY,
        },
      });

      const data = await cfRes.json();
      if (!cfRes.ok) {
        return res.status(cfRes.status).json(data);
      }

      const planId = data.order_tags?.plan_id || null;
      const expectedPlan = planId ? OFFICIAL_PLANS[planId] : null;
      const amountMatches = expectedPlan ? Number(data.order_amount) >= expectedPlan.amount : true;

      return res.json({
        ...data,
        verified_paid: data.order_status === 'PAID' && amountMatches,
        plan_id: planId,
      });
    } catch (err: any) {
      console.error("[Cashfree Verify Order Error]", err);
      return res.status(500).json({ error: err.message || "Failed to verify Cashfree order" });
    }
  });

  // Cashfree: Webhook Receiver with HMAC-SHA256 signature verification
  app.post("/api/cashfree/webhook", async (req: any, res) => {
    try {
      if (!CASHFREE_SECRET_KEY) {
        return res.status(500).json({ error: "Cashfree webhook secret not configured" });
      }
      const signature = req.headers['x-webhook-signature'] as string | undefined;
      const timestamp = req.headers['x-webhook-timestamp'] as string | undefined;
      const rawBody = req.rawBody || JSON.stringify(req.body || {});

      if (!signature || !timestamp) {
        return res.status(401).json({ error: "Missing Cashfree webhook signature headers" });
      }

      const expectedSig = crypto
        .createHmac('sha256', CASHFREE_SECRET_KEY)
        .update(`${timestamp}${rawBody}`)
        .digest('base64');

      const sigBuf = Buffer.from(signature, 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return res.status(401).json({ error: "Invalid Cashfree webhook signature" });
      }

      const webhookData = req.body;
      console.log("[Cashfree Webhook Verified]", webhookData?.type, webhookData?.data?.order?.order_id);
      return res.json({ status: "ok" });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  });

  // API health check route
  app.get("/api/health", (req, res) => {
    res.json({
      status: "ok",
      mode: process.env.NODE_ENV || "development",
      cashfree: {
        configured: Boolean(CASHFREE_APP_ID && CASHFREE_SECRET_KEY),
        environment: CASHFREE_ENV,
      }
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    console.log("Initializing Vite in development mode...");
    try {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
      console.log("Vite middleware initialized.");
    } catch (err) {
      console.error("Vite initialization failed:", err);
    }
  } else {
    console.log("Running in production mode...");
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

console.log("Calling startServer()...");
startServer().catch(err => {
  console.error("Failed to start server:", err);
});
