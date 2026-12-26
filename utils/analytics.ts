/**
 * Production Analytics & Error Telemetry for InvoiceProIn
 * Supports Google Analytics 4 (VITE_GA_MEASUREMENT_ID) and Microsoft Clarity (VITE_CLARITY_PROJECT_ID).
 * Zero overhead when IDs are not configured; never logs noisy console spam in production.
 */

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    clarity?: (...args: unknown[]) => void;
  }
}

const GA_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined)?.trim();
const CLARITY_ID = (import.meta.env.VITE_CLARITY_PROJECT_ID as string | undefined)?.trim();

let initialized = false;
let errorCountThisSession = 0;
const MAX_ERRORS_PER_SESSION = 10;

export const initAnalytics = () => {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // 1. Google Analytics 4 (strict measurement ID format check)
  if (GA_ID && /^G-[A-Z0-9]{6,16}$/i.test(GA_ID)) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag(...args: unknown[]) {
      window.dataLayer?.push(args);
    };
    window.gtag('js', new Date());
    window.gtag('config', GA_ID, { send_page_view: false });

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
    document.head.appendChild(script);
  }

  // 2. Microsoft Clarity (free heatmaps & session replays)
  if (CLARITY_ID && /^[a-z0-9]{6,20}$/i.test(CLARITY_ID)) {
    (function (c: any, l: Document, a: string, r: string, i: string) {
      c[a] =
        c[a] ||
        function (...args: unknown[]) {
          (c[a].q = c[a].q || []).push(args);
        };
      const t = l.createElement(r) as HTMLScriptElement;
      t.async = true;
      t.src = `https://www.clarity.ms/tag/${encodeURIComponent(i)}`;
      const y = l.getElementsByTagName(r)[0];
      y?.parentNode?.insertBefore(t, y);
    })(window, document, 'clarity', 'script', CLARITY_ID);
  }

  // 3. Global Unhandled Error & Promise Rejection Telemetry
  window.addEventListener('error', (event) => {
    trackError(event.message || 'Unhandled window error', {
      source: event.filename,
      line: event.lineno,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason =
      event.reason instanceof Error
        ? event.reason.message
        : typeof event.reason === 'string'
        ? event.reason
        : 'Unhandled promise rejection';
    trackError(reason, { type: 'unhandledrejection' });
  });
};

export const trackEvent = (eventName: string, properties?: Record<string, any>) => {
  if (import.meta.env.DEV) {
    console.log(`[Analytics Event] ${eventName}`, properties || {});
  }
  try {
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('event', eventName, properties || {});
    }
    if (typeof window !== 'undefined' && typeof window.clarity === 'function') {
      window.clarity('event', eventName);
    }
  } catch {}
};

export const trackPageView = (pageName: string) => {
  if (import.meta.env.DEV) {
    console.log(`[Analytics PageView] ${pageName}`);
  }
  try {
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('event', 'page_view', {
        page_title: `InvoiceProIn — ${pageName}`,
        page_path: `/${pageName.toLowerCase()}`,
      });
    }
  } catch {}
};

export const trackError = (description: string, context?: Record<string, any>) => {
  if (errorCountThisSession >= MAX_ERRORS_PER_SESSION) return;
  errorCountThisSession++;
  if (import.meta.env.DEV) {
    console.warn('[Telemetry Error]', description, context || {});
  }
  try {
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('event', 'exception', {
        description: String(description).slice(0, 150),
        fatal: false,
      });
    }
  } catch {}
};
