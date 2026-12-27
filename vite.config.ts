import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function cashfreeDevPlugin(env: Record<string, string>): Plugin {
  const appId = env.CASHFREE_APP_ID || env.VITE_CASHFREE_APP_ID;
  const secretKey = env.CASHFREE_SECRET_KEY;
  const isProd = (env.CASHFREE_ENV || env.VITE_CASHFREE_ENV) === 'production';
  const baseUrl = isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';

  return {
    name: 'cashfree-dev-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || '';

        if (req.method === 'POST' && url.startsWith('/api/cashfree/create-order')) {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            try {
              if (!appId || !secretKey) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Cashfree credentials missing in .env.local' }));
                return;
              }
              const parsed = bodyStr ? JSON.parse(bodyStr) : {};
              const OFFICIAL_PLANS: Record<string, { id: string; name: string; amount: number; invoiceLimit: number }> = {
                basic: { id: 'basic', name: 'Basic Monthly', amount: 49, invoiceLimit: 50 },
                standard: { id: 'standard', name: 'Standard Quarterly', amount: 129, invoiceLimit: 200 },
                premium: { id: 'premium', name: 'Premium Annual', amount: 399, invoiceLimit: 1000 },
                addon_50: { id: 'addon_50', name: 'Add-on 50 Invoices', amount: 29, invoiceLimit: 50 },
                addon_200: { id: 'addon_200', name: 'Add-on 200 Invoices', amount: 89, invoiceLimit: 200 },
                addon_500: { id: 'addon_500', name: 'Add-on 500 Invoices', amount: 199, invoiceLimit: 500 },
              };
              const plan = OFFICIAL_PLANS[parsed.plan_id];
              if (!plan) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Invalid or unsupported plan_id' }));
                return;
              }
              const payload = {
                ...parsed,
                order_amount: plan.amount,
                order_currency: 'INR',
                order_tags: { plan_id: plan.id },
              };
              const cfRes = await fetch(`${baseUrl}/orders`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-api-version': '2026-01-01',
                  'x-client-id': appId,
                  'x-client-secret': secretKey,
                },
                body: JSON.stringify(payload),
              });
              const data = await cfRes.json();
              res.writeHead(cfRes.status, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(data));
            } catch (err: any) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
          return;
        }

        if (req.method === 'GET' && url.startsWith('/api/cashfree/verify-order/')) {
          const orderId = decodeURIComponent(url.replace('/api/cashfree/verify-order/', '').split('?')[0]);
          if (!/^[a-zA-Z0-9_-]{1,50}$/.test(orderId)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid order_id format' }));
            return;
          }
          try {
            if (!appId || !secretKey) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Cashfree credentials missing in .env.local' }));
              return;
            }
            const cfRes = await fetch(`${baseUrl}/orders/${encodeURIComponent(orderId)}`, {
              method: 'GET',
              headers: {
                'Content-Type': 'application/json',
                'x-api-version': '2026-01-01',
                'x-client-id': appId,
                'x-client-secret': secretKey,
              },
            });
            const data = await cfRes.json();
            res.writeHead(cfRes.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(data));
          } catch (err: any) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
          return;
        }

        next();
      });
    }
  };
}

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [react(), tailwindcss(), cashfreeDevPlugin(env)],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      },
      build: {
        chunkSizeWarningLimit: 1200,
        modulePreload: {
          resolveDependencies: (_filename, deps) =>
            deps.filter((dep) => !dep.includes('vendor-pdf') && !dep.includes('InvoicePDF')),
        },
        rollupOptions: {
          output: {
            manualChunks(id) {
              if (id.includes('@react-pdf')) {
                return 'vendor-pdf';
              }
              if (id.includes('recharts') || id.includes('d3-')) {
                return 'vendor-charts';
              }
              if (id.includes('firebase')) {
                return 'vendor-firebase';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-icons';
              }
            }
          }
        }
      }
    };
});
